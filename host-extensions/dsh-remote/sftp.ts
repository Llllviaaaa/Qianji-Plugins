import { Buffer } from "node:buffer";
import { TextDecoder } from "node:util";
import { RemoteFault, type EntryKind } from "./protocol.ts";

// SFTP v3 over OpenSSH stdio. Only the operations below are emitted. In particular,
// paths are length-prefixed bytes, not arguments to a shell or the sftp CLI.
const TYPE = {
  init: 1, version: 2, open: 3, close: 4, read: 5, lstat: 7, fstat: 8,
  opendir: 11, readdir: 12, realpath: 16, status: 101, handle: 102, data: 103,
  name: 104, attrs: 105,
} as const;
const MAX_PACKET = 256 * 1024;
const MAX_HANDLE = 256; // SFTP v3's handle limit
export const READ_CHUNK = 16 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

type PathRecord = { name: string | undefined; kind: EntryKind };

export interface PacketPipe {
  read(length: number): Promise<Buffer>;
  write(packet: Buffer): Promise<void>;
}

export interface ReadonlySftp {
  realpath(path: string): Promise<string>;
  lstat(path: string): Promise<EntryKind>;
  fstat(handle: Buffer): Promise<EntryKind>;
  openDirectory(path: string): Promise<Buffer>;
  readDirectory(handle: Buffer): Promise<PathRecord[] | null>;
  openFile(path: string): Promise<Buffer>;
  readFile(handle: Buffer, offset: number, length: number): Promise<Buffer | null>;
  close(handle: Buffer): Promise<void>;
}

function malformed(): never {
  throw new RemoteFault("protocol");
}

function u32(value: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value);
  return out;
}

function str(value: string | Buffer): Buffer {
  const bytes = typeof value === "string" ? Buffer.from(value, "utf8") : value;
  return Buffer.concat([u32(bytes.length), bytes]);
}

class Cursor {
  private pos = 0;
  private readonly bytes: Buffer;

  constructor(bytes: Buffer) {
    this.bytes = bytes;
  }

  get remaining(): number { return this.bytes.length - this.pos; }

  private take(length: number): number {
    if (length > this.remaining) malformed();
    const start = this.pos;
    this.pos += length;
    return start;
  }

  u8(): number { return this.bytes[this.take(1)]; }
  u32(): number { return this.bytes.readUInt32BE(this.take(4)); }
  skip(length: number): void { this.take(length); }
  str(): Buffer {
    const len = this.u32();
    const start = this.take(len);
    return this.bytes.subarray(start, start + len);
  }
  end(): void { if (this.remaining !== 0) malformed(); }
}

function attributes(cursor: Cursor): EntryKind {
  const flags = cursor.u32();
  if ((flags & ~0x8000000f) !== 0) malformed();
  if (flags & 1) cursor.skip(8); // size (uint64)
  if (flags & 2) cursor.skip(8); // uid, gid
  const mode = flags & 4 ? cursor.u32() : 0;
  if (flags & 8) cursor.skip(8); // atime, mtime
  if (flags & 0x80000000) {
    const count = cursor.u32();
    if (count > Math.floor(cursor.remaining / 8)) malformed();
    for (let i = 0; i < count; i++) { cursor.str(); cursor.str(); }
  }
  switch (mode & 0o170000) {
    case 0o040000: return "directory";
    case 0o100000: return "file";
    case 0o120000: return "link";
    default: return "other";
  }
}

function names(cursor: Cursor): PathRecord[] {
  const count = cursor.u32();
  if (count === 0 || count > Math.floor(cursor.remaining / 12)) malformed();
  const entries: PathRecord[] = [];
  for (let i = 0; i < count; i++) {
    const rawName = cursor.str();
    cursor.str(); // v3 longname is display-only and is never used
    const kind = attributes(cursor);
    let name: string | undefined;
    try { name = decoder.decode(rawName); } catch { /* unsupported byte-encoded name */ }
    entries.push({ name, kind });
  }
  cursor.end();
  return entries;
}

const EOF = Symbol("EOF");

export class SftpV3 implements ReadonlySftp {
  private id = 0;
  private ready = false;
  private readonly pipe: PacketPipe;

  constructor(pipe: PacketPipe) {
    this.pipe = pipe;
  }

  private async exchange(type: number, fields: Buffer[]): Promise<Cursor> {
    const payload = Buffer.concat([Buffer.of(type), ...fields]);
    await this.pipe.write(Buffer.concat([u32(payload.length), payload]));
    const length = (await this.pipe.read(4)).readUInt32BE();
    if (length < 5 || length > MAX_PACKET) malformed();
    return new Cursor(await this.pipe.read(length));
  }

  async start(): Promise<void> {
    const version = await this.exchange(TYPE.init, [u32(3)]);
    if (version.u8() !== TYPE.version || version.u32() !== 3) malformed();
    // Negotiated extensions are not used, but must be well-formed string pairs.
    while (version.remaining) { version.str(); version.str(); }
    this.ready = true;
  }

  // Used serially: one outstanding request per SSH process.
  private async request(type: number, fields: Buffer[], expect: number, allowEof = false): Promise<Cursor | typeof EOF> {
    if (!this.ready) malformed();
    const id = ++this.id;
    const cursor = await this.exchange(type, [u32(id), ...fields]);
    const replyType = cursor.u8();
    if (cursor.u32() !== id) malformed();
    if (replyType === TYPE.status) {
      const code = cursor.u32();
      cursor.str(); cursor.str(); // do not relay server messages or paths to the UI
      cursor.end();
      if (code === 0 && expect === TYPE.status) return cursor;
      if (code === 0) malformed();
      if (code === 1 && allowEof) return EOF;
      if (code === 2) throw new RemoteFault("not_found");
      if (code === 3) throw new RemoteFault("permission");
      throw new RemoteFault("remote_error");
    }
    if (replyType !== expect) malformed();
    return cursor;
  }

  async realpath(path: string): Promise<string> {
    const response = await this.request(TYPE.realpath, [str(path)], TYPE.name);
    if (response === EOF) malformed();
    const records = names(response);
    if (records.length !== 1 || records[0].name === undefined) malformed();
    return records[0].name;
  }

  private async stat(type: number, target: string | Buffer): Promise<EntryKind> {
    const response = await this.request(type, [str(target)], TYPE.attrs);
    if (response === EOF) malformed();
    const kind = attributes(response);
    response.end();
    return kind;
  }

  lstat(path: string): Promise<EntryKind> { return this.stat(TYPE.lstat, path); }
  fstat(handle: Buffer): Promise<EntryKind> { return this.stat(TYPE.fstat, handle); }

  private async open(type: number, path: string, flags: Buffer[]): Promise<Buffer> {
    const response = await this.request(type, [str(path), ...flags], TYPE.handle);
    if (response === EOF) malformed();
    const handle = response.str();
    response.end();
    if (handle.length === 0 || handle.length > MAX_HANDLE) malformed();
    return handle;
  }

  openDirectory(path: string): Promise<Buffer> { return this.open(TYPE.opendir, path, []); }
  openFile(path: string): Promise<Buffer> { return this.open(TYPE.open, path, [u32(1), u32(0)]); } // SSH_FXF_READ

  async readDirectory(handle: Buffer): Promise<PathRecord[] | null> {
    const response = await this.request(TYPE.readdir, [str(handle)], TYPE.name, true);
    return response === EOF ? null : names(response);
  }

  async readFile(handle: Buffer, offset: number, length: number): Promise<Buffer | null> {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 0xffffffff ||
        !Number.isInteger(length) || length <= 0 || length > READ_CHUNK) malformed();
    const response = await this.request(TYPE.read, [str(handle), u32(0), u32(offset), u32(length)], TYPE.data, true);
    if (response === EOF) return null;
    const data = response.str();
    response.end();
    if (data.length === 0 || data.length > length) malformed();
    return data;
  }

  async close(handle: Buffer): Promise<void> {
    await this.request(TYPE.close, [str(handle)], TYPE.status);
  }
}

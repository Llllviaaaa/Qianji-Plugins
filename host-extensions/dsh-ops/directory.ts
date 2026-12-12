import { opendir } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";

interface Cursor {
  next(): string | null | Promise<string | null>;
  close(): unknown;
}

export interface LocalFs {
  plain?(path: string): boolean;
  localDrive?(root: string): boolean;
  directory?(path: string): Cursor | undefined | Promise<Cursor | undefined>;
}

// The installed Bun's fs.opendir() materializes a full readdir on first read.
// Use fixed OS directory cursor APIs on Bun instead of counting an eager listing.
interface Native {
  dlopen(library: string, definitions: Record<string, {
    args: "ptr"[];
    returns: "ptr" | "u32" | "i32";
  }>): { symbols: Record<string, (...args: (Buffer | number)[]) => number | bigint | null> };
  toArrayBuffer(ptr: number, offset: number, length: number): ArrayBuffer;
  read: { u16(ptr: number, offset: number): number };
}

function win32(ffi: Native): LocalFs {
  const api = ffi.dlopen("kernel32.dll", {
    GetDriveTypeW: { args: ["ptr"], returns: "u32" },
    GetFileAttributesW: { args: ["ptr"], returns: "u32" },
    FindFirstFileW: { args: ["ptr", "ptr"], returns: "ptr" },
    FindNextFileW: { args: ["ptr", "ptr"], returns: "i32" },
    FindClose: { args: ["ptr"], returns: "i32" },
  }).symbols;
  const wide = (str: string) => Buffer.from(`${str}\0`, "utf16le");
  return {
    localDrive: (root) => [2, 3, 5, 6].includes(Number(api.GetDriveTypeW(wide(root)))),
    plain(path) {
      const flags = Number(api.GetFileAttributesW(wide(toNamespacedPath(path))));
      // Device, reparse (including junctions), or offline placeholder.
      return flags !== 0xffffffff && (flags & 0x1440) === 0;
    },
    directory(path) {
      const data = Buffer.alloc(592); // WIN32_FIND_DATAW (cFileName = WCHAR[260] at byte 44).
      const handle = api.FindFirstFileW(wide(toNamespacedPath(join(path, "*"))), data);
      if (typeof handle !== "number" || handle <= 0) return; // INVALID_HANDLE_VALUE may be a bigint.
      let first = true;
      return {
        next() {
          if (!first && !api.FindNextFileW(handle, data)) return null;
          first = false;
          return data.toString("utf16le", 44, 564).split("\0", 1)[0];
        },
        close: () => api.FindClose(handle),
      };
    },
  };
}

function linux64(ffi: Native): LocalFs {
  const api = ffi.dlopen("libc.so.6", {
    opendir: { args: ["ptr"], returns: "ptr" },
    readdir: { args: ["ptr"], returns: "ptr" },
    closedir: { args: ["ptr"], returns: "i32" },
  }).symbols;
  const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  return {
    directory(path) {
      const handle = api.opendir(Buffer.from(`${path}\0`));
      if (typeof handle !== "number" || handle <= 0) return;
      return {
        next() {
          const ptr = api.readdir(handle);
          if (typeof ptr !== "number" || ptr <= 0) return null;
          // glibc x64/arm64 dirent: d_reclen at 16, d_name at 19.
          const length = Math.min(256, ffi.read.u16(ptr, 16) - 19);
          if (length <= 0) return "";
          const bytes = new Uint8Array(ffi.toArrayBuffer(ptr, 19, length));
          const nul = bytes.indexOf(0);
          try { return nul < 0 ? "" : utf8.decode(bytes.subarray(0, nul)); } catch { return ""; }
        },
        close: () => api.closedir(handle),
      };
    },
  };
}

async function load(): Promise<LocalFs | undefined> {
  if (process.versions.bun) {
    const specifier = "bun:ffi";
    if (process.platform === "win32") return win32(await import(specifier) as Native);
    if (process.platform === "linux" && (process.arch === "x64" || process.arch === "arm64")) {
      try { return linux64(await import(specifier) as Native); } catch { /* no bounded cursor here */ }
    }
    return {};
  }
  if (process.platform === "win32") return; // Requires the Windows reparse-point checks.
  return {
    async directory(path) {
      const dir = await opendir(path, { bufferSize: 16 });
      return { next: async () => (await dir.read())?.name ?? null, close: () => dir.close() };
    },
  };
}

let local: Promise<LocalFs | undefined> | undefined;
export function localFs(): Promise<LocalFs | undefined> {
  return local ??= load();
}

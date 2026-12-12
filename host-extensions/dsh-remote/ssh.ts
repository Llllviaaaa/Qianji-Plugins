import { Buffer } from "node:buffer";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { stat } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { type Profile } from "./profiles.ts";
import { RemoteFault } from "./protocol.ts";
import { SftpV3, type PacketPipe, type ReadonlySftp } from "./sftp.ts";

const OPERATION_MS = 20_000;
const MAX_BUFFERED = 512 * 1024;
const MAX_STDOUT = 4 * 1024 * 1024;
const MAX_STDERR = 16 * 1024;

export function systemSsh(platform: string): string {
  if (platform === "win32") return "C:\\Windows\\System32\\OpenSSH\\ssh.exe";
  if (platform === "linux" || platform === "darwin") return "/usr/bin/ssh";
  throw new RemoteFault("ssh_unavailable");
}

export function sshArgs(profile: Profile): string[] {
  // -F none ignores user AND system configs, including Match exec, ProxyCommand,
  // custom subsystems, and connection reuse. These profiles are direct targets.
  const options = [
    "BatchMode=yes", "StrictHostKeyChecking=yes", "UpdateHostKeys=no", "VerifyHostKeyDNS=no",
    "CheckHostIP=no", "NoHostAuthenticationForLocalhost=no", // don't add IP entries; the destination key is still pinned
    "UserKnownHostsFile=~/.ssh/known_hosts", "GlobalKnownHostsFile=none",
    "PreferredAuthentications=publickey", "PasswordAuthentication=no", "KbdInteractiveAuthentication=no",
    "NumberOfPasswordPrompts=0", "ForwardAgent=no", "ForwardX11=no", "ClearAllForwardings=yes",
    "PermitLocalCommand=no", "ControlMaster=no", "ControlPath=none", "EscapeChar=none",
    "ConnectionAttempts=1", "ConnectTimeout=8", "ServerAliveInterval=5", "ServerAliveCountMax=1",
  ];
  return ["-F", "none", "-T", "-s", ...options.flatMap((option) => ["-o", option]),
    "-l", profile.user, "-p", String(profile.port), "--", profile.host, "sftp"];
}

const SSH_ENV = new Set([
  "HOME", "USER", "LOGNAME", "SSH_AUTH_SOCK",
  "SYSTEMROOT", "WINDIR", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "PROGRAMDATA", "USERNAME", "TEMP", "TMP",
]);

function sshEnvironment(): NodeJS.ProcessEnv {
  // Keep the user's home and agent, not app secrets or providers/commands from
  // the harness environment. OpenSSH resolves identities itself.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    SSH_ENV.has(process.platform === "win32" ? name.toUpperCase() : name)));
  return { ...env, LC_ALL: "C", SSH_ASKPASS_REQUIRE: "never" };
}

function classifyStderr(stderr: string): RemoteFault {
  if (/host key verification failed|host identification has changed|host key is (?:known|revoked)/i.test(stderr)) {
    return new RemoteFault("host_key");
  }
  if (/permission denied|too many authentication failures/i.test(stderr)) return new RemoteFault("authentication");
  if (/subsystem request failed/i.test(stderr)) return new RemoteFault("sftp_unavailable");
  return new RemoteFault("connection");
}

export class SshPipe implements PacketPipe {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly stdout = Buffer.allocUnsafe(MAX_BUFFERED);
  private readonly stderr = Buffer.allocUnsafe(MAX_STDERR);
  private received = 0;
  private errorBytes = 0;
  private head = 0;
  private tail = 0;
  private wake?: () => void;
  private fault?: RemoteFault;
  private stopped = false;
  private readonly signal: AbortSignal;

  constructor(child: ChildProcessWithoutNullStreams, signal: AbortSignal) {
    this.signal = signal;
    this.child = child;
    this.child.on("error", (error: NodeJS.ErrnoException) => {
      this.stop(new RemoteFault(error.code === "ENOENT" || error.code === "EACCES" ? "ssh_unavailable" : "connection"));
    });
    this.child.once("close", () => {
      this.signal.removeEventListener("abort", this.abort);
      this.fail(classifyStderr(this.stderr.toString("utf8", 0, this.errorBytes)));
    });
    // A failed SSH handshake may close stdin before emitting useful stderr.
    // Observe the stream error, then let process exit or the deadline settle it.
    this.child.stdin.on("error", () => {});
    this.child.stdout.on("error", () => this.stop(new RemoteFault("connection")));
    this.child.stderr.on("error", () => this.stop(new RemoteFault("connection")));
    this.child.stderr.on("data", (chunk: Buffer) => {
      if (this.errorBytes + chunk.length > MAX_STDERR) return this.stop(new RemoteFault("limit"));
      this.errorBytes += chunk.copy(this.stderr, this.errorBytes);
    });
    this.child.stdout.on("data", (chunk: Buffer) => {
      this.received += chunk.length;
      const buffered = this.tail - this.head;
      if (this.received > MAX_STDOUT || buffered + chunk.length > MAX_BUFFERED) {
        return this.stop(new RemoteFault("limit"));
      }
      if (this.tail + chunk.length > MAX_BUFFERED) {
        this.stdout.copyWithin(0, this.head, this.tail);
        this.tail = buffered;
        this.head = 0;
      }
      this.tail += chunk.copy(this.stdout, this.tail);
      this.wake?.();
    });
    signal.addEventListener("abort", this.abort, { once: true });
    if (signal.aborted) this.abort();
  }

  private readonly abort = () => {
    this.stop(this.signal.reason instanceof RemoteFault ? this.signal.reason : new RemoteFault("cancelled"));
  };

  async read(length: number): Promise<Buffer> {
    while (this.tail - this.head < length && !this.fault) {
      await new Promise<void>((resolve) => { this.wake = resolve; });
      this.wake = undefined;
    }
    if (this.fault) throw this.fault;
    const bytes = Buffer.from(this.stdout.subarray(this.head, this.head + length));
    this.head += length;
    if (this.head === this.tail) this.head = this.tail = 0;
    return bytes;
  }

  async write(packet: Buffer): Promise<void> {
    if (this.fault) throw this.fault;
    // The client waits for each reply before sending another bounded packet.
    this.child.stdin.write(packet);
  }

  private fail(fault: RemoteFault): void {
    this.fault ??= fault;
    this.wake?.();
  }

  stop(fault = new RemoteFault("cancelled")): void {
    this.fail(fault);
    if (this.stopped) return;
    this.stopped = true;
    this.signal.removeEventListener("abort", this.abort);
    if (this.child.exitCode === null && this.child.signalCode === null && this.child.pid !== undefined) {
      try { this.child.kill("SIGKILL"); } catch { /* process may have exited */ }
    }
    this.child.stdin.destroy();
    this.child.stdout.destroy();
    this.child.stderr.destroy();
  }
}

// Bound the local setup check as well; never spawn after cancellation.
async function requireSetup(executable: string, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw signal.reason;
  let onAbort: () => void = () => {};
  try {
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    // Avoid invoking OpenSSH before the user's existing SSH directory and trust file
    // exist. The plugin never creates them or reads key material itself.
    const home = process.platform === "win32" ? homedir() : userInfo().homedir;
    const setup = Promise.all([executable, join(home, ".ssh", "known_hosts")].map((path) => stat(path).catch(() => undefined)));
    const [ssh, knownHosts] = await Promise.race([setup, aborted]);
    if (!ssh?.isFile()) throw new RemoteFault("ssh_unavailable");
    if (!knownHosts?.isFile()) throw new RemoteFault("host_key");
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

export type WithSftp = <T>(profile: Profile, signal: AbortSignal, use: (sftp: ReadonlySftp) => Promise<T>) => Promise<T>;

export const withSftp: WithSftp = async (profile, signal, use) => {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new RemoteFault("timeout")), OPERATION_MS);
  const bounded = AbortSignal.any([signal, deadline.signal]);
  let pipe: SshPipe | undefined;
  try {
    const executable = systemSsh(process.platform);
    await requireSetup(executable, bounded);
    bounded.throwIfAborted();
    const child = spawn(executable, sshArgs(profile), {
      stdio: ["pipe", "pipe", "pipe"], shell: false, windowsHide: true,
      cwd: dirname(executable), env: sshEnvironment(),
    });
    pipe = new SshPipe(child, bounded);
    const sftp = new SftpV3(pipe);
    await sftp.start();
    return await use(sftp);
  } catch (err) {
    if (err instanceof RemoteFault) throw err;
    throw new RemoteFault(bounded.aborted ? "cancelled" : "connection");
  } finally {
    clearTimeout(timer);
    pipe?.stop();
  }
};

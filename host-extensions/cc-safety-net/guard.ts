import type { ToolCall, ToolDecision } from "@qianji/tools";
import { shellWords, type Shell, type Word } from "./shell-words.ts";
import { absolutePath, DEFAULT_POLICY, policyPathMatch, type CompiledPolicy } from "./policy.ts";
import { isCliCredential } from "./rule-catalog.ts";

type InspectPath = (path: string) => string | undefined;
const CONFIG = "Safety Net could not apply the configured policy. Review the plugin settings.";
const UNVERIFIED = "Safety Net could not verify this shell structure in the selected mode. Use a simple, explicit operation.";
const DOWNLOAD = "Safety Net blocked a download piped into a shell. Review downloaded content before executing it.";
const EXECUTION = "Safety Net blocked inline interpreter execution in paranoid mode. Use a reviewed script file.";

export const MAX_INPUT_CHARS = 32_768;
const PROTECTED = "Safety Net blocked access to a protected file or directory. Use a non-sensitive project file instead.";
const DELETE = "Safety Net blocked a recursive or destructive file operation. Review the targets and use a narrower operation.";
const DISCARD = "Safety Net blocked a Git operation that could discard work or overwrite refs. Review the changes and use a non-destructive alternative.";
const TOO_LONG = "Safety Net could not inspect this input: it is too long. Use a smaller, explicit operation.";
const PRIVATE_DIRS = new Set([".git", ".dsh", ".qianji", ".cc-safety-net", ".ssh", ".gnupg", ".aws", ".gcp", ".azure", ".kube", ".docker", ".config", "private", ".private", "keys", ".keys"]);
const PRIVATE_NAMES = new Set([".envrc", ".npmrc", ".netrc", "_netrc", ".pypirc", ".gitconfig", ".git-credentials", ".boto", "auth.json", "kubeconfig"]);
const PRIVATE_NAME = /^(?:\.env(?:$|[._-])|\.?credentials?(?:$|[._-])|\.?secrets?(?:$|[._-])|id_(?:rsa|dsa|ecdsa|ed25519)(?:$|[._-])|service[-_]account(?:$|[._-]))|\.(?:pem|key|pfx|p12|ppk|jks|keystore|kdbx)(?:\.(?:bak|old|orig))?$/i;

export function pathRisk(path: string): string | undefined {
  if (path.length > MAX_INPUT_CHARS) return TOO_LONG;
  return classifyPath(path, false);
}

function classifyPath(path: string, allowFile: boolean): string | undefined {
  const file = path.replace(/^(?:Microsoft\.PowerShell\.Core\\)?FileSystem::/i, "").replace(/^[a-z]:/i, "");
  // Windows may ignore trailing dots/spaces; an ADS still belongs to its base file.
  const parts = file.split(/[\\/]/).map((part) => part.split(":", 1)[0].replace(/[. ]+$/, "").toLowerCase()).filter(Boolean);
  if (isCliCredential(parts)) return PROTECTED;
  for (let i = 0; i < parts.length; i++) {
    const name = parts[i];
    if (PRIVATE_DIRS.has(name) || (!(allowFile && i === parts.length - 1) &&
      (PRIVATE_NAMES.has(name) || PRIVATE_NAME.test(name) || EXTRA_SECRET_EXTENSION.test(name) || /_(?:rsa|dsa|ed25519|ecdsa)$/.test(name)))) return PROTECTED;
  }
  return undefined;
}

const EXTRA_SECRET_EXTENSION = /\.(?:agilekeychain|asc|bek|cscfg|fve|gnucash|keychain|kwallet|mdf|ovpn|pcap|pkcs12|psafe3|rdp|sdf|tblk|tpm|keypair|keyring|kdb)$/i;

export function pathInspector(policy: CompiledPolicy, workspace: string, allowExceptions = true): InspectPath {
  return (path) => {
    if (policy.invalid) return CONFIG;
    if (path.length > MAX_INPUT_CHARS) return TOO_LONG;
    const matched = policyPathMatch(path, policy, workspace);
    if (matched === "deny") return PROTECTED;
    const resolved = absolutePath(path, workspace);
    const allowFile = allowExceptions && matched === "allow";
    return classifyPath(path, allowFile) ?? (resolved ? classifyPath(resolved, allowFile) : undefined);
  };
}

function flags(args: string[]): string[] {
  const end = args.indexOf("--");
  return end < 0 ? args : args.slice(0, end);
}

function hasShort(args: string[], letter: string): boolean {
  return args.some((arg) => /^-[a-z]+$/i.test(arg) && arg.includes(letter));
}

function operands(args: string[], valueOptions?: Set<string>): string[] {
  const paths: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") { paths.push(...args.slice(i + 1)); break; }
    if (arg === "-" || !arg.startsWith("-")) paths.push(arg);
    else if (valueOptions?.has(arg)) i++;
  }
  return paths;
}

const GIT_GLOBAL_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--super-prefix"]);
const GIT_PUSH_VALUE = new Set(["-o", "--push-option", "--receive-pack", "--exec", "--repo"]);
const GIT_RESTORE_VALUE = new Set(["-s", "--source", "--conflict", "--pathspec-from-file"]);
function gitRisk(args: string[], pathRisk: InspectPath): string | undefined {
  let i = 0;
  while (args[i]?.startsWith("-")) {
    const flag = args[i++];
    if (flag === "--help" || flag === "--version") return;
    if ((flag === "-c" && /^alias\./i.test(args[i] ?? "")) || /^-calias\./i.test(flag)) return DISCARD;
    if (GIT_GLOBAL_VALUE.has(flag)) i++;
  }
  const sub = args[i];
  const rest = args.slice(i + 1);
  const opts = flags(rest);
  if (opts.includes("--help")) return;
  const dryRun = opts.includes("--dry-run") || hasShort(opts, "n");
  const force = opts.includes("--force") || hasShort(opts, "f");
  switch (sub) {
    case "reset": return opts.includes("--hard") || opts.includes("--merge") ? DISCARD : undefined;
    case "clean": return force && !dryRun ? DISCARD : undefined;
    case "push": return !dryRun && (force || opts.includes("--mirror") || opts.includes("--delete") || hasShort(opts, "d") ||
      operands(rest, GIT_PUSH_VALUE).some((arg) => /^\+[^+]|^:[^:]/.test(arg))) ? DISCARD : undefined;
    case "branch": return hasShort(opts, "D") || force && (opts.includes("--delete") || hasShort(opts, "d")) ? DISCARD : undefined;
    case "rebase": case "merge": return opts.includes("--abort") ? DISCARD : undefined;
    case "tag": return opts.includes("--delete") || hasShort(opts, "d") ? DISCARD : undefined;
    case "reflog": return rest[0] === "delete" || rest[0] === "drop" ? DISCARD : undefined;
    case "stash": return rest[0] === "clear" || rest[0] === "drop" ? DISCARD : undefined;
    case "switch": return force || opts.includes("--discard-changes") ? DISCARD : undefined;
    case "worktree": return rest[0] === "remove" && force ? DISCARD : undefined;
    case "rm":
      if (!dryRun && !opts.includes("--cached") && (force || opts.includes("-r")) && operands(rest).length) return DELETE;
      return operands(rest).some((arg) => pathRisk(arg)) ? PROTECTED : undefined;
    case "checkout":
    case "restore": {
      const separator = rest.indexOf("--");
      const paths = separator === -1 ? operands(rest, GIT_RESTORE_VALUE) : rest.slice(separator + 1);
      if ((sub === "restore" || separator !== -1) && paths.some((arg) => pathRisk(arg))) return PROTECTED;
      if (sub === "checkout" && force) return DISCARD;
      if (opts.includes("--patch") || hasShort(opts, "p")) return;
      if (sub === "restore" && (opts.includes("--staged") || hasShort(opts, "S")) &&
        !opts.includes("--worktree") && !hasShort(opts, "W")) return;
      if (opts.some((arg) => arg === "--pathspec-from-file" || arg.startsWith("--pathspec-from-file="))) return DISCARD;
      if (paths.length && (sub === "restore" || separator !== -1 || paths.length > 1)) return DISCARD;
      if (paths.some((arg) => /(?:^|[\\/])[.*][\\/]?$/.test(arg) || arg === ":/")) return DISCARD;
    }
  }
  return undefined;
}

const POSIX_FILES = new Set(["cat", "tac", "head", "tail", "more", "less", "strings", "wc", "nl", "xxd", "base64", "tee", "touch", "truncate", "cp", "mv", "rm", "rmdir", "grep", "rg"]);
const COUNT_OPTIONS = new Set(["-n", "-c", "--lines", "--bytes", "-s", "--size", "-l", "-w", "-W"]);
const GREP_VALUE = new Set(["-A", "-B", "-C", "-m", "--after-context", "--before-context", "--context", "--max-count", "--include", "--exclude", "--exclude-dir", "-g", "--glob", "--iglob", "-t", "-T", "--type", "--type-not", "--max-depth", "--max-filesize", "-j", "--threads", "--encoding", "--color", "--colors", "-r", "--replace"]);

function posixPathRisk(verb: string, args: string[], pathRisk: InspectPath): string | undefined {
  const search = verb === "grep" || verb === "rg";
  let pattern = !search;
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (options && arg === "--") { options = false; continue; }
    if (options && arg.startsWith("-") && arg !== "-") {
      if (search) {
        if (arg === "--regexp" || arg === "--file") {
          const value = args[++i];
          if (arg === "--file" && value && pathRisk(value)) return PROTECTED;
          pattern = true;
        } else if (arg.startsWith("--regexp=") || arg.startsWith("--file=")) {
          if (arg.startsWith("--file=") && pathRisk(arg.slice(7))) return PROTECTED;
          pattern = true;
        } else if (!arg.startsWith("--")) {
          for (let j = 1; j < arg.length; j++) {
            const flag = arg[j];
            if (flag === "e" || flag === "f") {
              const value = arg.slice(j + 1) || args[++i];
              if (flag === "f" && value && pathRisk(value)) return PROTECTED;
              pattern = true;
              break;
            }
            if (GREP_VALUE.has(`-${flag}`) && (flag !== "r" || verb === "rg")) {
              if (j + 1 === arg.length) i++;
              break;
            }
          }
        } else if (GREP_VALUE.has(arg)) i++;
      } else if (arg === "--target-directory" || arg === "--reference" || arg === "-t" && (verb === "cp" || verb === "mv")) {
        const value = args[++i];
        if (value && pathRisk(value)) return PROTECTED;
      } else if (arg.startsWith("--target-directory=") || arg.startsWith("--reference=")) {
        if (pathRisk(arg.slice(arg.indexOf("=") + 1))) return PROTECTED;
      } else if ((verb === "head" || verb === "tail" || verb === "xxd" || verb === "truncate" || verb === "base64") && COUNT_OPTIONS.has(arg)) i++;
      continue;
    }
    if (!pattern) { pattern = true; continue; }
    const reason = pathRisk(arg);
    if (reason) return reason;
  }
  return undefined;
}

const PS_READ = new Set(["get-content", "gc", "cat", "type", "get-childitem", "gci", "dir", "ls"]);
const PS_WRITE = new Set(["set-content", "sc", "add-content", "ac", "clear-content", "clc", "out-file", "new-item", "ni"]);
const PS_MOVE = new Set(["copy-item", "cpi", "cp", "copy", "move-item", "mi", "mv", "move", "rename-item", "rni", "ren"]);
const PS_REMOVE = new Set(["remove-item", "ri", "rm", "del", "erase", "rmdir", "rd"]);
const PS_PATH = new Set(["-path", "-literalpath", "-lp", "-pspath", "-filepath", "-destination", "-newname"]);
const PS_VALUE = new Set(["-value", "-inputobject", "-filter", "-include", "-exclude", "-encoding", "-delimiter", "-totalcount", "-tail", "-readcount", "-stream", "-itemtype", "-name", "-width", "-depth", "-erroraction", "-ea", "-errorvariable", "-outvariable", "-outbuffer", "-warningaction", "-informationaction", "-pattern", "-context", "-culture"]);

function psPathRisk(verb: string, args: Word[], pathRisk: InspectPath): string | undefined {
  const pathCount = PS_WRITE.has(verb) ? 1 : PS_MOVE.has(verb) ? 2 : Infinity;
  const namedPaths: string[] = [];
  const positional: string[][] = [];
  let hasPattern = verb !== "select-string" && verb !== "sls";
  const optionName = (word: Word) => word.value.toLowerCase().split(":", 1)[0];
  const isPath = (option: string) => PS_PATH.has(option) || (option === "-name" && (verb === "ni" || verb === "new-item"));

  // Join a simple comma-separated argument list; commas inside quotes are filename data.
  function list(start: number, offset: number): { values: string[]; end: number } {
    const values: string[] = [];
    for (let i = start; i < args.length; i++, offset = 0) {
      const word = args[i];
      for (const comma of word.commas ?? []) {
        if (comma < offset) continue;
        values.push(word.value.slice(offset, comma));
        offset = comma + 1;
      }
      if (offset !== word.value.length || word.commas?.at(-1) !== offset - 1) {
        values.push(word.value.slice(offset));
        return { values, end: i };
      }
    }
    return { values, end: args.length - 1 };
  }

  let pathOptions = 0;
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    const option = optionName(word);
    if (word.option) {
      const path = isPath(option);
      if (!path && !PS_VALUE.has(option)) continue;
      const data = word.value.length > option.length ? list(i, option.length + 1) : list(i + 1, 0);
      if (path) {
        pathOptions += option === "-name" ? 0 : 1;
        namedPaths.push(...data.values);
      }
      if (option === "-pattern") hasPattern = true;
      i = Math.max(i, data.end);
    } else {
      const data = list(i, 0);
      positional.push(data.values);
      i = data.end;
    }
  }
  if (!hasPattern) positional.shift();
  return namedPaths.some((path) => pathRisk(path)) ||
    positional.slice(0, Math.max(0, pathCount - pathOptions)).some((paths) => paths.some((path) => pathRisk(path))) ? PROTECTED : undefined;
}

function executable(word: string): string {
  return word.split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.exe$/, "");
}

const ASSIGNMENT = /^[a-z_][a-z0-9_]*=/i;
function bashCommandStart(words: string[]): number {
  let index = 0;
  while (ASSIGNMENT.test(words[index] ?? "")) index++;
  for (let level = 0; level < 4; level++) {
    const verb = executable(words[index] ?? "");
    if (verb === "env") {
      index++;
      if (words[index] === "--") index++;
      while (ASSIGNMENT.test(words[index] ?? "")) index++;
    } else if (verb === "sudo" || verb === "command") {
      index++;
      if (verb === "command" && words[index] === "-p") index++;
      if (verb === "sudo" && words[index] === "-u") index += 2;
      if (words[index] === "--") index++;
    } else break;
  }
  return index;
}

const FIND_VALUE = new Set(["-name", "-iname", "-path", "-ipath", "-wholename", "-iwholename", "-regex", "-iregex", "-type", "-xtype", "-size", "-mtime", "-mmin", "-maxdepth", "-mindepth", "-printf", "-user", "-group", "-perm"]);
function findRisk(args: string[], pathRisk: InspectPath, strict: boolean): string | undefined {
  let expression = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (!expression && /^-[HLP]$/.test(arg)) continue;
    expression ||= arg.startsWith("-") || /^[!()]$/.test(arg);
    if (!expression) {
      const reason = pathRisk(arg);
      if (reason) return reason;
    } else if (FIND_VALUE.has(arg)) index++;
    else if (arg === "-delete") return DELETE;
    else if (arg === "-exec" || arg === "-execdir") {
      const child = executable(args[index + 1] ?? "");
      let end = index + 2;
      while (end < args.length && args[end] !== "+" && args[end] !== ";") end++;
      const childFlags = flags(args.slice(index + 2, end));
      if (child === "rm" && (hasShort(childFlags, "r") || hasShort(childFlags, "R") || childFlags.includes("--recursive"))) return DELETE;
      if (strict) return UNVERIFIED;
      index = end;
    }
  }
}

const DOS_REMOVE = new Set(["del", "erase", "rd", "rmdir"]);
function segmentRisk(tokens: Word[], shell: Shell, pathRisk: InspectPath, policy: CompiledPolicy, depth: number): string | undefined {
  const words = tokens.map((token) => token.value);
  let start = shell === "bash" ? bashCommandStart(words) : 0;
  let verb = executable(words[start] ?? "");
  // A simple, already tokenized CMD invocation (no nested script evaluation).
  const cmd = verb === "cmd" && words[start + 1]?.toLowerCase() === "/c";
  if (cmd) { start += 2; verb = executable(words[start] ?? ""); }
  const args = words.slice(start + 1);
  const opts = flags(args);
  if (verb === "git") return gitRisk(args, pathRisk);
  if (verb === "find") {
    const match = findRisk(args, pathRisk, policy.strict);
    if (match) return match;
  }
  if (verb === "shred") return DELETE;
  if ((verb === "dd" && args.some((arg) => arg.startsWith("of=") && devicePath(arg.slice(3)))) ||
      (/^(?:mkfs(?:\.[\w-]+)?|mke2fs|newfs)$/.test(verb) && args.some(devicePath))) return DELETE;
  if (verb === "rsync" && opts.some((arg) => /^--(?:delete(?:$|-)|remove-source-files$)/.test(arg)) &&
      !opts.includes("--dry-run") && !hasShort(opts, "n")) return DELETE;
  const nestedShell = shellArgument(verb, args);
  if (nestedShell) {
    if (policy.paranoid) return EXECUTION;
    if (depth >= 4) return policy.strict ? UNVERIFIED : undefined;
    return inspectCommand(nestedShell.script, nestedShell.shell, pathRisk, policy, depth + 1);
  }
  if (policy.paranoid && ONE_LINER.test(verb) && opts.some((arg) => /^-(?:c|e|r|p|eval)$|^--eval(?:$|=)/i.test(arg))) return EXECUTION;
  if (opts.includes("--help") || opts.includes("--version")) return;
  if (verb === "format" && args.some((arg) => /^[a-z]:$/i.test(arg))) return DELETE;
  if (DOS_REMOVE.has(verb) && opts.some((arg) => arg.toLowerCase() === "/s")) return DELETE;
  if (!cmd && shell === "powershell") {
    const switches = tokens.slice(start + 1).filter((arg) => arg.option).map((arg) => arg.value);
    const whatIf = switches.some((arg) => /^-whatif(?::\$true)?$/i.test(arg));
    if (!whatIf && ((PS_REMOVE.has(verb) && switches.some((arg) => /^-(?:r|recurse)(?::\$true)?$/i.test(arg))) || verb === "format-volume")) return DELETE;
    if (PS_REMOVE.has(verb) || PS_READ.has(verb) || PS_WRITE.has(verb) || PS_MOVE.has(verb) || verb === "select-string" || verb === "sls") {
      return psPathRisk(verb, tokens.slice(start + 1), pathRisk);
    }
  }
  if (verb === "rm" && (opts.includes("--recursive") || hasShort(opts, "r") || hasShort(opts, "R")) && operands(args).length) return DELETE;
  if (POSIX_FILES.has(verb) || (cmd && (DOS_REMOVE.has(verb) || verb === "type" || verb === "copy" || verb === "move"))) {
    return posixPathRisk(verb, args, pathRisk);
  }
  return undefined;
}

const POSIX_SHELL = /^(?:sh|bash|dash|zsh|ksh|fish)$/;
const PS_SHELL = /^(?:powershell|pwsh)$/;
const DOWNLOAD_TOOL = /^(?:curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm)$/;
const PIPE_EXECUTION = /^(?:iex|invoke-expression)$/;
const ONE_LINER = /^(?:python[\d.]*|py|node|bun|deno|ruby|perl|php)$/;

function devicePath(path: string): boolean {
  return /^\/dev\//.test(path) && !/^\/dev\/(?:null|zero|full|stdin|stdout|stderr)$/.test(path);
}

function shellArgument(verb: string, args: string[]): { shell: Shell; script: string } | undefined {
  const shell = POSIX_SHELL.test(verb) ? "bash" : PS_SHELL.test(verb) ? "powershell" : undefined;
  if (!shell) return;
  const index = flags(args).findIndex((arg) => shell === "bash" ? /^-[a-z]*c[a-z]*$/.test(arg) : /^-(?:c|command)$/i.test(arg));
  if (index < 0 || !args[index + 1]) return;
  return { shell, script: shell === "powershell" ? args.slice(index + 1).join(" ") : args[index + 1] };
}

function inspectCommand(command: string, shell: Shell, pathRisk: InspectPath, policy: CompiledPolicy, depth: number): string | undefined {
  let downloaded = false;
  const segments = shellWords(command, shell);
  for (let next = segments.next(); ; next = segments.next()) {
    if (next.done) return next.value && policy.strict ? UNVERIFIED : undefined;
    const { words: segment, piped } = next.value;
    const words: Word[] = [];
    for (let i = 0; i < segment.length; i++) {
      const token = segment[i];
      if (!token.redirect) { words.push(token); continue; }
      const target = segment[i + 1];
      if (!target || target.redirect) continue;
      i++;
      if (token.redirect === "path") {
        if (token.value !== "<" && devicePath(target.value)) return DELETE;
        if (policy.strict && target.dynamic) return UNVERIFIED;
        const reason = pathRisk(target.value);
        if (reason) return reason;
      }
    }
    const index = shell === "bash" ? bashCommandStart(words.map((word) => word.value)) : 0;
    if (policy.strict && (words[index]?.dynamic || words.slice(index + 1).some((word) => word.option && word.dynamic))) return UNVERIFIED;
    const verb = executable(words[index]?.value ?? "");
    if (downloaded && (POSIX_SHELL.test(verb) || PS_SHELL.test(verb) || PIPE_EXECUTION.test(verb))) return DOWNLOAD;
    if (policy.strict && (verb === "source" || verb === "." || verb === "eval" || PIPE_EXECUTION.test(verb))) return UNVERIFIED;
    downloaded = piped && (downloaded || DOWNLOAD_TOOL.test(verb));
    const reason = segmentRisk(words, shell, pathRisk, policy, depth);
    if (reason) return reason;
  }
}

export function commandRisk(command: string, shell: Shell = "bash", policy = DEFAULT_POLICY, workspace = ""): string | undefined {
  if (policy.invalid) return CONFIG;
  if (command.length > MAX_INPUT_CHARS) return TOO_LONG;
  return inspectCommand(command, shell, pathInspector(policy, workspace, false), policy, 0);
}

// Installed tool-fs schemas use `path`; installed tool-bash exposes either
// `bash` or `powershell` with `command`. Never scan text bodies or search patterns.
const FILE_TOOLS = new Set(["read", "write", "edit", "ls", "find", "grep"]);
export function checkToolCall(call: ToolCall, policy = DEFAULT_POLICY, workspace = ""): Extract<ToolDecision, { deny: true }> | undefined {
  let reason: string | undefined;
  if (FILE_TOOLS.has(call.name)) {
    if (typeof call.args.path === "string") reason = pathInspector(policy, workspace)(call.args.path);
  } else if ((call.name === "bash" || call.name === "powershell" || policy.commandTools.has(call.name)) && typeof call.args.command === "string") {
    reason = commandRisk(call.args.command, call.name === "powershell" ? "powershell" : "bash", policy, workspace);
  }
  return reason ? { deny: true, reason } : undefined;
}

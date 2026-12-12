import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { RemoteFault, type ProfileSummary } from "./protocol.ts";

const MAX_PROFILES = 12;
const MAX_DEPTH = 32;
const MAX_PATH_BYTES = 2048;
const INVALID_COMPONENT = /[\\/:\p{Cc}\p{Cf}\p{Cs}]/u;
const DESTINATION = /^([a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63})@([a-zA-Z0-9.-]{1,253})(?::([1-9][0-9]{0,4}))?$/u;
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const NUMERIC_HOST = /^(?:0x[0-9a-f]+|[0-9]+)(?:\.(?:0x[0-9a-f]+|[0-9]+))*$/u;

export interface Profile extends ProfileSummary {
  user: string;
  host: string;
  port: number;
}

export function isComponent(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 255 &&
    value !== "." && value !== ".." && !INVALID_COMPONENT.test(value) && Buffer.byteLength(value) <= 255;
}

function absoluteParts(path: string): string[] | undefined {
  if (path === "/") return [];
  if (!path.startsWith("/") || path.length > MAX_PATH_BYTES || Buffer.byteLength(path) > MAX_PATH_BYTES) return;
  const parts = path.slice(1).split("/");
  if (parts.length <= MAX_DEPTH && parts.every(isComponent)) return parts;
}

export function parseTrail(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_DEPTH) throw new RemoteFault("invalid_request");
  const trail = Array.from(value);
  if (!trail.every(isComponent) || Buffer.byteLength(trail.join("/")) >= MAX_PATH_BYTES) {
    throw new RemoteFault("invalid_request");
  }
  return trail;
}

export function joinRemote(root: string, trail: readonly string[]): string {
  if (trail.length > MAX_DEPTH || !trail.every(isComponent)) throw new RemoteFault("invalid_request");
  const target = trail.length === 0 ? root : `${root === "/" ? "" : root}/${trail.join("/")}`;
  if (!absoluteParts(target)) throw new RemoteFault("invalid_request");
  return target;
}

export function isWithinRoot(root: string, resolved: string): boolean {
  const base = absoluteParts(root);
  const path = absoluteParts(resolved);
  return !!base && !!path && path.length >= base.length && base.every((part, i) => path[i] === part);
}

// One string fits Qianji's built-in plugin settings editor. No client-supplied destinations.
export function parseProfiles(config: unknown): { profiles: Profile[]; invalidConfiguration: boolean } {
  const input = config != null && typeof config === "object" ? (config as { workspaces?: unknown }).workspaces : undefined;
  const empty = { profiles: [], invalidConfiguration: false };
  const invalid = { profiles: [], invalidConfiguration: true };
  if (input === undefined || input === "") return empty;
  if (typeof input !== "string" || input.length > 8192 || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(input)) return invalid;
  if (input.trim() === "") return empty;
  const items = input.split(";");
  if (items.length > MAX_PROFILES) return invalid;
  const ids = new Set<string>();
  const profiles: Profile[] = [];
  for (const item of items) {
    const match = /^([^ ]+) +(.+)$/u.exec(item.trim());
    if (!match) return invalid;
    const [, endpoint, root] = match;
    const address = DESTINATION.exec(endpoint);
    if (!address || !absoluteParts(root)) return invalid;
    const user = address[1];
    const host = address[2].toLowerCase();
    const port = address[3] === undefined ? 22 : Number(address[3]);
    if (port > 65535 || !host.split(".").every((label) => HOST_LABEL.test(label)) ||
        (NUMERIC_HOST.test(host) && isIP(host) !== 4)) return invalid;
    const destination = `${user}@${host}${port === 22 ? "" : `:${port}`}`;
    const id = createHash("sha256").update(`${destination}\0${root}`).digest("hex").slice(0, 24);
    if (ids.has(id)) return invalid;
    ids.add(id);
    profiles.push({ id, destination, user, host, port, root });
  }
  return { profiles, invalidConfiguration: false };
}

export function summarize(profile: Profile): ProfileSummary {
  const { id, destination, root } = profile;
  return { id, destination, root };
}

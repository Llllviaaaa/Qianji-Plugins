import type { ProfileSummary } from "./protocol.ts";

export function matchingProfiles(profiles: readonly ProfileSummary[], filter: string) {
  const query = filter.trim().toLowerCase();
  return profiles.filter(({ destination, root }) => !query || [destination, root].some((part) => part.toLowerCase().includes(query)));
}

// The user chooses a *configured* directory. Never synthesize a new SFTP root
// from the search box or replace a vanished selection with a different host.
export function pickerState(profiles: readonly ProfileSummary[], filter: string, selected: string) {
  const matches = matchingProfiles(profiles, filter);
  const hosts = [...new Set(matches.map(({ destination }) => destination))];
  const target = selected ? matches.find(({ id }) => id === selected) : matches[0];
  const directories = matches.filter((profile) => profile.destination === target?.destination);
  return { matches, hosts, directories, target };
}

export interface HostDraft {
  user: string;
  host: string;
  port: string;
  root: string;
}

export function splitEntry(item = ""): HostDraft {
  const match = /^([^@ ]+)@([^: ]+)(?::([0-9]+))? +(.+)$/u.exec(item.trim());
  return { user: match?.[1] ?? "", host: match?.[2] ?? "", port: match?.[3] ?? "22", root: match?.[4] ?? "" };
}

export function updateEntry(initial: string, index: number, fields?: HostDraft): string | undefined {
  const rows = initial.trim() ? initial.split(";").map((item) => item.trim()) : [];
  if (index < 0 || index > rows.length) return;
  if (fields) {
    const { user, host, port, root } = fields;
    if (!user || !host || !/^[1-9]\d{0,4}$/u.test(port) || Number(port) > 65535 || !root.startsWith("/")) return;
    if (/[\s@;:]/u.test(user + host) || /[;\p{Cc}]/u.test(root) || root.trim() !== root) return;
    rows[index] = user + "@" + host + (port === "22" ? "" : ":" + port) + " " + root;
  } else {
    if (index === rows.length) return;
    rows.splice(index, 1);
  }
  return rows.join("; ");
}

import type { Engine } from "./model.ts";

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", hellip: "…", ndash: "–", mdash: "—" };

function decode(value: string): string {
  return value.replace(/&(#x[\da-f]{1,8}|#\d{1,10}|[a-z]{2,8});/gi, (original, key: string) => {
    if (key[0] !== "#") return Object.hasOwn(ENTITIES, key.toLowerCase()) ? ENTITIES[key.toLowerCase()] : original;
    const hex = key[1]?.toLowerCase() === "x";
    const point = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : "�";
  });
}

export function cleanText(value: string, max: number): string {
  return decode(value).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function bingDestination(value: string): string | undefined {
  if (!/^a1[\w+/-]+={0,2}$/.test(value) || value.length > 5500) return;
  const raw = value.slice(2).replace(/-/g, "+").replace(/_/g, "/");
  try { return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(raw), (char) => char.charCodeAt(0))); }
  catch { return; }
}

export function resultUrl(engine: Engine, value: string): string | undefined {
  if (value.length > 6500) return;
  try {
    const base = engine === "bing" ? "https://www.bing.com" : "https://duckduckgo.com";
    const target = decode(value).trim();
    if (target.length > 6500 || /[\u0000-\u001f\u007f]/.test(target)) return;
    let url = new URL(target, base);
    if ((engine === "duckduckgo" || engine === "ddg-lite") && /^(?:www\.|lite\.|html\.)?duckduckgo\.com$/i.test(url.hostname) && url.pathname === "/l/") {
      const decoded = url.searchParams.get("uddg");
      if (!decoded) return;
      url = new URL(decoded);
    } else if (engine === "bing" && /^(?:www\.)?bing\.com$/i.test(url.hostname) && url.pathname === "/ck/a") {
      const decoded = bingDestination(url.searchParams.get("u") ?? "");
      if (!decoded) return;
      url = new URL(decoded);
    } else if (!/^https?:\/\/|^\/\//i.test(target)) return;
    if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname.includes(".") || /(?:^|\.)(?:local|localhost|internal|lan|home|test|invalid|onion|arpa)$/.test(url.hostname.replace(/\.$/, "")) || /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) || url.username || url.password) return;
    url.hash = "";
    return url.href.length <= 2000 ? url.href : undefined;
  } catch { return; }
}

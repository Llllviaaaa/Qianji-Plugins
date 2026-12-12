import type { Engine, Hit } from "./model.ts";

// Compare normalized addresses, but always display an actual provider URL.
// Keep meaningful parameters, path case and trailing slashes intact.
function identity(raw: string) {
  const url = new URL(raw);
  const params = new URLSearchParams();
  let tracking = 0;
  for (const [key, value] of url.searchParams) {
    if (/^(?:utm_.+|gclid|fbclid|msclkid|dclid|mc_cid|mc_eid)$/i.test(key)) tracking++;
    else params.append(key, value);
  }
  params.sort();
  return { key: url.host + url.pathname + "?" + params, secure: url.protocol === "https:", tracking };
}

// Avoid substring hits like "pi" in "topic". Adjacent Han pairs also match
// unsegmented Chinese titles and mixed Chinese/English queries.
function terms(input: string, includeSingleHan = false) {
  const words = new Set<string>();
  const text = input.normalize("NFKC").toLowerCase().replace(/(\p{Script=Han}+)/gu, " $1 ");
  for (const token of text.match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (!/\p{Script=Han}/u.test(token) || [...token].length === 1) words.add(token);
    else {
      const chars = [...token];
      if (includeSingleHan) for (const char of chars) words.add(char);
      for (let i = 1; i < chars.length; i++) words.add(chars[i - 1] + chars[i]);
    }
  }
  return words;
}

type Candidate = {
  hit: Hit & { seenIn: Engine[] };
  address: ReturnType<typeof identity>;
  quality: number;
  bestPosition: number;
};

export function createRanking(query: string) {
  const keys = [...terms(query)];
  const singleHan = keys.some((term) => /^\p{Script=Han}$/u.test(term));
  const rows = new Map<string, Candidate>();
  let relevant = false;
  function add(engine: Engine, hits: Hit[]) {
    for (const [position, hit] of hits.entries()) {
      const title = terms(hit.title, singleHan);
      const snippet = terms(hit.snippet, singleHan);
      const covered = keys.filter((term) => title.has(term) || snippet.has(term)).length;
      const coverage = keys.length ? covered / keys.length : 1;
      // With no usable terms, defer to the provider rather than sending
      // punctuation-only queries to additional fallback engines.
      if (coverage >= 0.5) relevant = true;
      const titleCoverage = keys.filter((term) => title.has(term)).length / Math.max(keys.length, 1);
      const quality = 100 * coverage + 15 * titleCoverage + (hit.snippet ? 3 : 0);
      const address = identity(hit.url);
      const known = rows.get(address.key);
      if (!known) {
        rows.set(address.key, { hit: { ...hit, seenIn: [engine] }, address, quality, bestPosition: position });
        continue;
      }
      const seenIn = known.hit.seenIn;
      if (!seenIn.includes(engine)) seenIn.push(engine);
      known.bestPosition = Math.min(known.bestPosition, position);
      if (quality > known.quality) {
        known.hit = { ...hit, url: known.hit.url, seenIn };
        known.quality = quality;
      }
      if (address.secure !== known.address.secure ? address.secure : address.tracking < known.address.tracking) {
        known.hit.url = hit.url;
        known.address = address;
      }
    }
  }

  function top(limit: number) {
    const score = (entry: Candidate) => entry.quality + 10 * Math.min(3, entry.hit.seenIn.length - 1) + 6 / (1 + entry.bestPosition);
    return [...rows.values()].sort((a, b) => score(b) - score(a)).slice(0, limit).map((entry) => entry.hit);
  }
  return { add, top, hasRelevant: () => relevant };
}

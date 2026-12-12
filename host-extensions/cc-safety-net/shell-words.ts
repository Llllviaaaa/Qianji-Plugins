export type Shell = "bash" | "powershell";
export type Word = { value: string; redirect?: "path" | "other"; commas?: number[]; option?: boolean; dynamic?: boolean };
export type Segment = { words: Word[]; piped: boolean };

/** Lex simple command segments without treating quoted text or redirect destinations as commands. */
export function* shellWords(script: string, shell: Shell): Generator<Segment, boolean> {
  const powershell = shell === "powershell";
  let words: Word[] = [];
  let value = "";
  let started = false;
  let quote = "";
  let commas: number[] | undefined;
  let option = false;
  let dynamic = false;
  let unverified = false;
  const flush = () => {
    if (started) words.push({ value, commas, option, dynamic });
    value = "";
    commas = undefined;
    option = false;
    dynamic = false;
    started = false;
  };

  for (let i = 0; i < script.length; i++) {
    const c = script[i];
    const next = script[i + 1];
    const escaped = powershell ? c === "`" && quote !== "'" : c === "\\" &&
      (!quote || (quote === '"' && next !== undefined && '\\"$`\r\n'.includes(next)));
    if (escaped && next !== undefined) {
      i++;
      if (next === "\n") continue;
      if (next === "\r" && script[i + 1] === "\n") { i++; continue; }
      value += next;
      started = true;
      continue;
    }
    if (quote !== "'" && c === "$" && next && /[\w{(]/.test(next)) dynamic = true;
    if (quote !== "'" && (c === "$" && next === "(" || !powershell && c === "`")) unverified = true;
    if (quote) {
      if (c !== quote) value += c;
      else if (powershell && next === quote) { value += c; i++; }
      else quote = "";
      continue;
    }
    if (c === '"' || c === "'") {
      started = true;
      quote = c;
      continue;
    }
    if (powershell && c === "<" && next === "#") {
      const end = script.indexOf("#>", i + 2);
      if (end < 0) return true;
      i = end + 1;
      continue;
    }
    if (c === "#" && !started) {
      while (i + 1 < script.length && script[i + 1] !== "\n") i++;
      continue;
    }
    if (c === "<" || c === ">" || (!powershell && c === "&" && next === ">")) {
      // An adjacent numeric prefix is a stream/descriptor selector.
      if (/^\d+$/.test(value)) { value = ""; started = false; commas = undefined; }
      flush();
      if (!powershell && c === "<" && next === "<") {
        if (script[i + 2] !== "<") {
          // A here-document body is data, not a sequence of shell commands.
          if (words.length) yield { words, piped: false };
          return true;
        }
        words.push({ value: "<<<", redirect: "other" });
        i += 2;
      } else if (next === "&") {
        words.push({ value: c, redirect: "other" });
        i++;
      } else {
        words.push({ value: c, redirect: "path" });
        if (next === ">" || next === "|") i++;
        if (c === "&" && script[i + 1] === ">") i++;
      }
      continue;
    }
    if (c === "(" || c === ")" || !started && (c === "{" || c === "}" || powershell && c === "@") || c === "&" && powershell && next !== "&") unverified = true;
    if (c === "\n" || c === ";" || c === "|" || c === "&") {
      flush();
      if (words.length) yield { words, piped: c === "|" && next !== "|" };
      words = [];
      if ((c === "|" || c === "&") && next === c) i++;
      continue;
    }
    if (/\s/.test(c)) flush();
    else {
      if (powershell && c === ",") (commas ??= []).push(value.length);
      if (!started && c === "-") option = true;
      started = true;
      value += c;
    }
  }
  if (!quote) {
    flush();
    if (words.length) yield { words, piped: false };
  }
  return Boolean(quote) || unverified;
}

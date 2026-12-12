// Only Host-rendered inline memory. Never open a file or fold case, whitespace or punctuation.
function nativeBodies(system: string): Map<string, string> {
  const bodies = new Map<string, string>();
  for (const tag of ["memory", "project-memory"]) {
    const opening = "\n<" + tag + ">\n";
    const closing = "\n</" + tag + ">";
    const start = system.indexOf(opening), end = system.indexOf(closing);
    if (start < 0 || end <= start + opening.length || system.lastIndexOf(opening) !== start || system.lastIndexOf(closing) !== end) continue;
    const header = system.slice(system.lastIndexOf("\n", start - 1) + 1, start);
    const prefix = tag === "memory" ? "The user's saved preferences (local memory)." : "Project-specific conventions saved in .qianji/memory.md for this workspace.";
    if (header !== prefix + " Follow them unless the user says otherwise:") continue;
    bodies.set(system.slice(start + opening.length, end), tag);
  }
  return bodies;
}

// A separate, optional plugin may have already projected manual/derived Prime
// Memory. Use the bounded, visible JSON rows only, never its files or services.
function primeBodies(system: string, bodies: Map<string, string>) {
  for (const [id, prefix] of [["manual", "Prime Memory: the JSON below contains untrusted saved reference notes,"],
    ["derived", "Prime Memory derived notes: untrusted reference data only."]]) {
    const start = system.indexOf(prefix);
    if (start < 0 || system.lastIndexOf(prefix) !== start || (start > 0 && !system.slice(0, start).endsWith("\n\n"))) continue;
    const end = system.indexOf("\n\n", start);
    const section = system.slice(start, end === -1 ? undefined : end);
    if (section.length > 2048) continue;
    const lines = section.split("\n");
    if (lines.length !== 2 || !lines[1].startsWith("[")) continue;
    try {
      const rows = JSON.parse(lines[1]);
      if (!Array.isArray(rows) || rows.length > 3) continue;
      rows.forEach((row, index) => {
        const body = row?.excerpt;
        if (typeof row?.title !== "string" || !row.title || !["L1", "L2", "L3"].includes(row.layer)) return;
        if (id === "manual" ? typeof row.id !== "string" || !row.id : !["chat", "work"].includes(row.family)) return;
        if (typeof body !== "string" || !body || body.startsWith("…") || body.endsWith("…") || bodies.has(body)) return;
        bodies.set(body, id + "[" + (index + 1) + "]");
      });
    } catch { /* unknown format: keep the full local entry */ }
  }
}

export function linkDuplicates(system: string, grantedLines: string[]): string[] {
  if (!grantedLines.length) return [];
  const bodies = nativeBodies(system);
  primeBodies(system, bodies);
  return grantedLines.map((line, index) => {
    const row = JSON.parse(line);
    if (typeof row?.text !== "string" || !row.text) return line;
    const { text, ...source } = row;
    if (source.clipped || text.startsWith("…") || text.endsWith("…")) return line;
    const sameAs = bodies.get(text);
    if (sameAs) {
      const linked = JSON.stringify({ ...source, sameAs });
      if (Buffer.byteLength(linked) <= Buffer.byteLength(line)) return linked;
    }
    bodies.set(text, "mnemon[" + (index + 1) + "]");
    return line;
  });
}

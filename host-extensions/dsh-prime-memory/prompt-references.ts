import type { LlmRequest } from "@qianji/llm";
import type { PromptEnv } from "@qianji/system-prompt";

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

type Section = { id: "manual" | "derived"; text: string };
/** Qianji 0.4 creates a fresh read schema per prompt. The schema survives
 * shallow array filtering by other middleware and routing retries.
 * Without that exact association leave the prompt alone. A forged header in an
 * unrelated prompt must never authorize rewriting another plugin's content.
 */
export class PromptReferences {
  private readonly granted = new WeakMap<PromptEnv["tools"][number], { sessionId: string; sections: Section[] }>();

  remember(env: PromptEnv, id: Section["id"], text: string | undefined): string | undefined {
    if (!text) return;
    const schema = env.tools.find((tool) => tool.name === "dsh_prime_memory_read");
    if (!schema) return text;
    const previous = this.granted.get(schema);
    const sections = previous?.sessionId === env.sessionId ? previous.sections.filter((s) => s.id !== id) : [];
    sections.push({ id, text });
    this.granted.set(schema, { sessionId: env.sessionId, sections });
    return text;
  }

  collapse(request: LlmRequest): void {
    if (!request.system || !request.tools || !request.sessionId) return;
    const schema = request.tools.find((tool) => tool.name === "dsh_prime_memory_read");
    if (!schema) return;
    const offer = this.granted.get(schema);
    if (!offer || request.sessionId !== offer.sessionId) return;
    let system = request.system;
    const bodies = nativeBodies(system);
    for (const { id, text } of offer.sections) {
      const start = system.indexOf(text);
      if (start < 0 || system.lastIndexOf(text) !== start) continue;
      if (start && !system.slice(0, start).endsWith("\n\n")) continue;
      const end = start + text.length;
      if (end !== system.length && !system.startsWith("\n\n", end)) continue;
      const split = text.indexOf("\n");
      if (split < 0) continue;
      let rows: { excerpt: string }[];
      try { rows = JSON.parse(text.slice(split + 1)); } catch { continue; }
      if (!Array.isArray(rows) || rows.some((row) => typeof row?.excerpt !== "string" || !row.excerpt)) continue;
      const linked = rows.map(({ excerpt, ...source }, index) => {
        if (excerpt.startsWith("…") || excerpt.endsWith("…")) return rows[index];
        const sameAs = bodies.get(excerpt);
        if (sameAs) return { ...source, sameAs };
        bodies.set(excerpt, id + "[" + (index + 1) + "]");
        return rows[index];
      });
      const rendered = text.slice(0, split + 1) + JSON.stringify(linked).replace(/</gu, "\\u003c").replace(/>/gu, "\\u003e");
      if (Buffer.byteLength(rendered) <= Buffer.byteLength(text)) system = system.slice(0, start) + rendered + system.slice(end);
    }
    request.system = system;
  }
}

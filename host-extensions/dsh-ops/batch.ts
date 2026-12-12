import { randomUUID } from "node:crypto";
import type { ToolDefinition, ToolOutput, Tools } from "@qianji/tools";
import { FIND, MAX_FILE_RESULTS, MAX_PATHS, READ, batchMetadata, json, numberBetween, only, record, validFind, validRead } from "./file-tools.ts";
import { LIMITS, relativeParts } from "./workspace.ts";

const MAX_STEPS = 4;
interface PathRef { step: string; index: number }
type Step = { id: string; tool: typeof FIND | typeof READ; args: Record<string, unknown>; ref?: PathRef };
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;

function plan(value: unknown): Step[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_STEPS) return;
  const previous = new Map<string, Step>();
  for (const item of value) {
    if (!record(item) || !only(item, ["id", "tool", "args"]) || typeof item.id !== "string" || !ID.test(item.id) || previous.has(item.id) || !record(item.args)) return;
    const { id, tool, args } = item;
    if (tool === FIND && validFind(args)) previous.set(id, { id, tool, args: { ...args } });
    else if (tool === READ) {
      if (validRead(args)) previous.set(id, { id, tool, args: { ...args } });
      else if (record(args.path) && only(args.path, ["$ref"]) && record(args.path.$ref)) {
        const ref = args.path.$ref;
        if (!only(ref, ["step", "index"]) || typeof ref.step !== "string" || previous.get(ref.step)?.tool !== FIND ||
            !numberBetween(ref.index, 0, MAX_PATHS - 1) || !validRead({ ...args, path: "placeholder" })) return;
        previous.set(id, { id, tool, args: { ...args, path: undefined }, ref: { step: ref.step, index: ref.index } });
      } else return;
    } else return;
  }
  return [...previous.values()];
}

function structured(output: ToolOutput): Record<string, unknown> | undefined {
  if (output.isError || output.content.length !== 1 || output.content[0].type !== "text") return;
  const text = output.content[0].text;
  if (Buffer.byteLength(text) > MAX_FILE_RESULTS) return;
  try {
    const result: unknown = JSON.parse(text);
    return record(result) ? result : undefined;
  } catch { return; }
}

export function batchTool(tools: Tools, find: ToolDefinition, read: ToolDefinition): ToolDefinition {
  return {
    ...batchMetadata,
    name: "ops_batch",
    description: "Run 1–4 ordered workspace find/read steps; halts on errors. A read path can be {\"$ref\":{\"step\":\"find_id\",\"index\":0}} to select an earlier find result (zero-based). No other tools or code.",
    timeoutMs: LIMITS.timeMs * MAX_STEPS + 1_000,
    parameters: {
      type: "object", additionalProperties: false, required: ["steps"],
      properties: {
        steps: {
          type: "array", minItems: 1, maxItems: MAX_STEPS,
          items: {
            type: "object", additionalProperties: false, required: ["id", "tool", "args"],
            properties: {
              id: { type: "string", maxLength: 32 }, tool: { enum: [FIND, READ] },
              args: { type: "object", description: "Find: {pattern,limit?}. Read: {path,startLine?,lineCount?}. A read path can also be {$ref:{step,index}}." },
            },
          },
        },
      },
    },
    async execute(args, env) {
      const steps = only(args, ["steps"]) && plan(args.steps);
      if (!steps) return json({ error: "Invalid batch: supply 1–4 distinct ordered find/read steps; references must select a prior find step." }, true);
      const results: { id: string; tool: string; result: Record<string, unknown> }[] = [];
      const previous = new Map<string, Record<string, unknown>>();
      let bytes = 0;
      for (const step of steps) {
        const fail = (error: string) => json({ results, failed: step.id, error }, true);
        if (env.signal.aborted || env.steeringSignal?.aborted) return fail("Cancelled.");
        const expected = step.tool === FIND ? find : read;
        const registered = tools.get(step.tool);
        if (registered?.execute !== expected.execute || registered.readOnly !== true) return fail("File tool unavailable.");
        const stepArgs = { ...step.args };
        if (step.ref) {
          const paths = previous.get(step.ref.step)?.paths;
          const path: unknown = Array.isArray(paths) ? paths[step.ref.index] : undefined;
          if (!relativeParts(path)) return fail("Referenced path is unavailable.");
          stepArgs.path = path;
        }
        // Start a normal Host call for each step so session restrictions, permission
        // listeners, tool-guards and audit listeners are applied independently.
        const output = await tools.execute({ name: step.tool, id: `ops-batch-${randomUUID()}`, args: stepArgs }, {
          sessionId: env.sessionId, cwd: env.cwd, signal: env.signal, steeringSignal: env.steeringSignal,
        });
        if (env.signal.aborted || env.steeringSignal?.aborted) return fail("Cancelled.");
        const result = structured(output);
        if (!result) return fail("File step denied, failed or returned an unavailable result.");
        const item = { id: step.id, tool: step.tool, result };
        bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
        if (bytes > LIMITS.outputBytes - 512) return fail("Batch output budget reached.");
        results.push(item);
        previous.set(step.id, result);
      }
      return json({ results });
    },
  };
}

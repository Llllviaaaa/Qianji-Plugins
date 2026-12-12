import type { LlmRequest, Message, StreamChunk } from "@qianji/llm";
import { MemoryError } from "./model.ts";
import type { DistillAdapter, Route } from "./pipeline-model.ts";

export class UnapprovedDistillationRoute extends MemoryError {
  constructor() { super("千机选择了未经批准的蒸馏模型或供应商。已阻止发送片段，已保留待处理任务。"); }
}

type Grant = { route: Route; signal: AbortSignal; live: boolean; denied: boolean };
const rejectAttempt = async function* (): AsyncGenerator<StreamChunk> {
  // An invalid-request failure does not trigger retry or another failover. No inspection marker in the request or error.
  yield { type: "finish", reason: "error", error: { kind: "invalid-request", retryable: false, message: "已拒绝模型请求。" } };
};

export function createDistillationRouteGuard(stream: DistillAdapter) {
  // Host 0.4.0 routes each attempt before llm/request and shallow-copies its messages array.
  // Identity follows each attempt without annotating model-visible content or ordinary requests.
  const grants = new WeakMap<Message, Grant>();
  return {
    middleware(request: LlmRequest, next: () => AsyncIterable<StreamChunk>): AsyncIterable<StreamChunk> {
      for (const message of request.messages) {
        const grant = grants.get(message);
        if (!grant) continue;
        if (!grant.live || grant.signal.aborted || grant.route.provider !== request.provider || grant.route.model !== request.model) {
          grant.denied = true;
          return rejectAttempt();
        }
      }
      return next();
    },
    async *stream(request: LlmRequest, signal: AbortSignal): AsyncGenerator<StreamChunk> {
      if (request.messages.length !== 1) throw new MemoryError("蒸馏请求无效。");
      const grant: Grant = { route: { provider: request.provider, model: request.model }, signal, live: true, denied: false };
      grants.set(request.messages[0], grant);
      try {
        for await (const chunk of stream(request, signal)) {
          if (grant.denied) throw new UnapprovedDistillationRoute();
          yield chunk;
        }
        if (grant.denied) throw new UnapprovedDistillationRoute();
      } finally {
        // An attempt retained by a misbehaving adapter cannot outlive authorization.
        // Weak keys disappear when Host releases the message; no cross-request/global model state.
        grant.live = false;
      }
    },
  };
}

import type { Context } from "@deepseek-ai/cordis";
import { callHostRpc, useHostRpcQuery, useNavigationState } from "@qianji/client";
import { Button, Dialog } from "@qianji/client-primitives";
import { useState, useSyncExternalStore } from "react";

interface Question {
  reviewId?: string;
  requestId: string;
  kind: string;
  title: string;
  message: string;
}
interface Pending { requests: Question[] }

// Only watch for confirmations during this plugin's own outstanding page actions.
// Never adopt another workspace's or another window's question by its title.
const active = new Set<string>();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const snapshot = () => [...active].join(",");
const notify = () => { for (const listener of listeners) listener(); };

export async function reviewedRpc<T>(method: string, params: Record<string, unknown>) {
  const reviewId = crypto.randomUUID();
  active.add(reviewId);
  notify();
  try { return await callHostRpc<T>(method, { ...params, reviewId }); }
  finally { active.delete(reviewId); notify(); }
}

function Confirmation({ request }: { request: Question }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function answer(value: boolean) {
    if (busy || !request.reviewId || !active.has(request.reviewId)) return;
    setBusy(true);
    try {
      // Guard against Host reconnects that reuse ui-N request ids.
      const pending = await callHostRpc<Pending>("ui.pending");
      if (!active.has(request.reviewId) || !pending.requests.some((item) => item.requestId === request.requestId
        && item.reviewId === request.reviewId && item.kind === "confirm" && item.title === request.title && item.message === request.message)) return;
      await callHostRpc("ui.respond", { requestId: request.requestId, value });
    } catch {
      setError("暂时无法提交，请重新核对后再试。");
    } finally { setBusy(false); }
  }
  return <Dialog open title={request.title} onOpenChange={(open) => { if (!open) void answer(false); }}
    footer={<><Button variant="secondary" disabled={busy} autoFocus onClick={() => void answer(false)}>拒绝</Button>
      <Button variant="primary" disabled={busy} onClick={(event) => { if (event.isTrusted) void answer(true); }}>确认</Button></>}>
    <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: 1.6, userSelect: "text" }}>{request.message}</div>
    {error && <p role="alert">{error}</p>}
  </Dialog>;
}

function ReviewQueue() {
  const nav = useNavigationState();
  const result = useHostRpcQuery<Pending>("ui.pending", {}, { refreshIntervalMs: 400 });
  const request = result.data?.requests.find(item => item.kind === "confirm" && item.reviewId && active.has(item.reviewId));
  if (!request) return null;
  // The regular conversation already has a visible native approval dock. Hub
  // pages, settings and the new session screen do not.
  const dock = nav?.extensionRequest as { id?: string } | undefined;
  if (dock?.id === request.requestId && !nav?.hubView && !nav?.settingsOpen && !nav?.newTask && !nav?.draftMode) return null;
  return <Confirmation key={request.requestId} request={request} />;
}

function ReviewHost() {
  const ids = useSyncExternalStore(subscribe, snapshot);
  return ids ? <ReviewQueue key={ids} /> : null;
}

export function registerReviews(ctx: Context, id: string) {
  ctx.slots.register("shell.modals", { id: id + "-confirmation", component: ReviewHost });
  ctx.effect(() => () => { active.clear(); listeners.clear(); });
}

import type { Ui } from "@qianji/ui";

// Same Host question, deadline and strict boolean response as Ui.confirm. Only
// page-initiated requests have a correlation id. It never authorizes an action.
export async function askReview(ui: Pick<Ui, "confirm"> & Partial<Pick<Ui, "ask">>, reviewId: unknown, sessionId: string | undefined, title: string, message: string, signal?: AbortSignal) {
  if (reviewId === undefined || !ui.ask) return ui.confirm(sessionId, title, message, signal);
  if (typeof reviewId !== "string" || !/^[a-f0-9-]{36}$/i.test(reviewId)) return false;
  const question = { kind: "confirm" as const, title, message, reviewId };
  return (await ui.ask(sessionId, question, signal)) === true;
}

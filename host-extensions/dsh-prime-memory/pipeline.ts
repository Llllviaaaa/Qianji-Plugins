import { randomUUID } from "node:crypto";
import { clip, MemoryError, object } from "./model.ts";
import { distill, sanitized, type Capture, type DistillAdapter, type Family, type Mode, type Route, type Stage } from "./pipeline-model.ts";
import { allowed, blankState, BATCH, decodeState, doc, extract, list, MAX_ATOMS, MAX_CAPTURED, MAX_SCENES, MAX_SESSIONS, type Document, type SessionMemory, type State } from "./pipeline-state.ts";
import { PipelineFiles } from "./pipeline-storage.ts";
import { MODE_LABEL, type PipelineView, type Revision } from "./shared.ts";
import type { Workspace } from "./store.ts";

export const IDLE_MS = 300_000;
const L2_MIN = 5;
const L3_MIN = 20;
const STARTING_BATCH = [1, 2, 4, BATCH];
const stale = () => new MemoryError("自动记忆设置已变更。若仍处于启用状态，请重试。");
const inactive = () => new MemoryError("本会话的自动记忆已关闭。使用 /memory on … 可申请开启。");
const active = (entry?: SessionMemory): entry is SessionMemory => !!entry && entry.mode !== "off";
const threshold = (entry: SessionMemory) => STARTING_BATCH[Math.min(entry.batches, STARTING_BATCH.length - 1)];
const pending = (entry: SessionMemory) => entry.captured.filter(({ seq }) => seq > entry.cursor);
const fold = (value: string) => value.toLowerCase().replace(/[\p{P}\s]/gu, "");
const keyOf = (note: Document) => fold(note.body);
const payload = ({ title, body }: Document): Document => ({ title: sanitized(title, 120), body: sanitized(body, 900) });

type Stats = { lookups: number; hits: number; entries: number; last: string[]; stage: Stage | null; error: string | null; completed: number };
const blankStats = (): Stats => ({ lookups: 0, hits: 0, entries: 0, last: [], stage: null, error: null, completed: 0 });

export class Pipeline {
  private readonly files: PipelineFiles<State>;
  private readonly global = new AbortController();
  private running: { key: string; controller: AbortController } | undefined;
  private readonly stats = new Map<string, Stats>();
  private readonly idle = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(dataDir: string, private readonly adapter: DistillAdapter, private readonly canRoute: (route: Route) => boolean) {
    this.files = new PipelineFiles(dataDir, decodeState);
  }
  dispose(): void {
    this.global.abort();
    for (const timer of this.idle.values()) clearTimeout(timer);
    this.idle.clear();
    this.stats.clear();
  }
  read(scope: Workspace): Promise<State | undefined> { return this.files.read(scope); }
  private key(scope: Workspace, session: string): string { return `${scope.key}:${session}`; }
  instrumentation(scope: Workspace, session: string): Stats {
    const key = this.key(scope, session);
    const stats = this.stats.get(key) ?? blankStats();
    if (this.stats.size >= 256 && !this.stats.has(key)) this.stats.delete(this.stats.keys().next().value!);
    this.stats.set(key, stats);
    return stats;
  }
  readiness(scope: Workspace, session: string): boolean { return this.running?.key === this.key(scope, session); }
  cancel(scope: Workspace, session: string): boolean {
    if (!this.readiness(scope, session)) return false;
    this.running?.controller.abort();
    return true;
  }
  closeSession(session: string): void {
    const suffix = `:${session}`;
    if (this.running?.key.endsWith(suffix)) this.running.controller.abort();
    for (const [key, timer] of this.idle.entries()) if (key.endsWith(suffix)) { clearTimeout(timer); this.idle.delete(key); }
    for (const key of this.stats.keys()) if (key.endsWith(suffix)) this.stats.delete(key);
  }
  private unschedule(scope: Workspace, session: string): void {
    const key = this.key(scope, session);
    clearTimeout(this.idle.get(key));
    this.idle.delete(key);
  }
  async settings(scope: Workspace, session: string, next: { mode: Mode; route: Route; from: number; recall: boolean }, signal: AbortSignal, expected: Revision): Promise<void> {
    const combined = AbortSignal.any([signal, this.global.signal]);
    await this.files.transaction(scope, combined, (before) => {
      const state = before ?? blankState(scope.key);
      const entry = state.sessions[session];
      if ((entry?.generation ?? null) !== expected) throw stale();
      this.cancel(scope, session);
      this.unschedule(scope, session);
      if (!entry && next.mode === "off") return { result: undefined };
      if (!entry && Object.keys(state.sessions).length >= MAX_SESSIONS) throw new MemoryError("本工作区启用自动记忆的会话数已达上限。");
      if (next.mode === "off" && entry) {
        entry.mode = "off";
        entry.recall = false;
        entry.generation = randomUUID();
      } else {
        // Every new consent starts a fresh capture window. Never send an earlier grant's pending messages to a different route/family.
        state.sessions[session] = { ...next, cursor: next.from, captured: [], batches: 0, generation: randomUUID() };
      }
      return { next: state, result: undefined };
    });
  }
  async recallSetting(scope: Workspace, session: string, recall: boolean, generation: string, signal: AbortSignal, expectedRecall: boolean): Promise<void> {
    await this.files.transaction(scope, AbortSignal.any([this.global.signal, signal]), (before) => {
      const entry = before?.sessions[session];
      if (!before || !active(entry) || entry.generation !== generation || entry.recall !== expectedRecall) throw stale();
      if (entry.recall === recall) return { result: undefined };
      entry.recall = recall;
      // Settings revision excludes recall so a recall toggle never invalidates in-flight distillation.
      return { next: before, result: undefined };
    });
  }
  async capture(scope: Workspace, session: string, item: Capture, generation: string): Promise<void> {
    await this.files.transaction(scope, this.global.signal, (before) => {
      const entry = before?.sessions[session];
      if (!before || !active(entry) || entry.generation !== generation || item.seq <= entry.from || item.seq <= entry.cursor ||
          entry.captured.some(({ seq }) => seq === item.seq)) return { result: undefined };
      if (entry.captured.length >= MAX_CAPTURED && entry.captured[0].seq > entry.cursor) throw new MemoryError("L0 待处理队列已满，新片段未保存。使用 /memory run 处理积压内容。");
      entry.captured = [...entry.captured, item].sort((a, b) => a.seq - b.seq).slice(-MAX_CAPTURED);
      return { next: before, result: undefined };
    });
  }
  async rewind(scope: Workspace, session: string, seq: number): Promise<void> {
    this.cancel(scope, session);
    await this.files.transaction(scope, this.global.signal, (before) => {
      const entry = before?.sessions[session];
      if (!before || !active(entry)) return { result: undefined };
      entry.captured = entry.captured.filter((item) => item.seq <= seq);
      return { next: before, result: undefined };
    });
  }
  schedule(scope: Workspace, session: string): void {
    if (this.global.signal.aborted) return;
    this.unschedule(scope, session);
    if (this.idle.size >= MAX_SESSIONS) return;
    const timer = setTimeout(() => {
      this.idle.delete(this.key(scope, session));
      void this.run(scope, session, "idle", this.global.signal).catch(() => {});
    }, IDLE_MS);
    this.idle.set(this.key(scope, session), timer);
  }
  async run(scope: Workspace, session: string, trigger: "auto" | "idle" | "manual", parent: AbortSignal): Promise<boolean> {
    if (this.running) {
      if (trigger === "manual") throw new MemoryError("已有蒸馏任务正在运行。");
      return false;
    }
    const controller = new AbortController();
    const token = { key: this.key(scope, session), controller };
    this.running = token;
    const signal = AbortSignal.any([parent, this.global.signal, controller.signal]);
    let stats: Stats | undefined;
    try {
      const state = await this.read(scope);
      const entry = state?.sessions[session];
      if (!state || !active(entry)) {
        if (trigger === "manual") throw inactive();
        return false;
      }
      signal.throwIfAborted();
      stats = this.instrumentation(scope, session);
      const { generation, route } = entry;
      const families = allowed(entry.mode);
      const force = trigger === "manual";
      const batch = pending(entry).slice(0, BATCH);
      const call = async <T>(stage: Stage, input: unknown, parse: (output: unknown) => T): Promise<T> => {
        stats!.stage = stage;
        signal.throwIfAborted();
        if (!this.canRoute(route)) throw new MemoryError("已批准的供应商不可用，未发送片段。");
        const output = await distill(this.adapter, route, stage, input, signal);
        try { return parse(output); }
        catch { throw new MemoryError(`${stage} 输出未通过校验。已保留待处理任务。`); }
      };
      const commit = (update: (state: State, current: SessionMemory) => void) => this.files.transaction(scope, signal, (before) => {
        const current = before?.sessions[session];
        if (!before || !active(current) || current.generation !== generation) throw stale();
        update(before, current);
        return { next: before, result: undefined };
      });
      let changed = false;
      if (batch.length && (trigger !== "auto" || batch.length >= threshold(entry))) {
        const items = await call("L1", { excerpts: batch, families }, (output) => extract(output, families, batch, session));
        await commit((current, settings) => {
          if (!batch.every((item) => settings.captured.some((capture) => capture.seq === item.seq && capture.text === item.text))) throw stale();
          for (const { family, atom } of items) {
            const bucket = current.buckets[family];
            if (!bucket.atoms.some((old) => keyOf(old) === keyOf(atom))) {
              bucket.atoms = [...bucket.atoms, { ...atom, index: ++bucket.count }].slice(-MAX_ATOMS);
              bucket.epoch++;
            }
          }
          settings.cursor = batch[batch.length - 1].seq;
          settings.batches++;
        });
        changed = true;
      }
      for (const family of families) {
        const current = await this.read(scope);
        const bucket = current!.buckets[family];
        const nextAtoms = bucket.atoms.filter(({ index }) => index > bucket.integrated).slice(0, 12);
        if (nextAtoms.length && (force || bucket.count - bucket.integrated >= L2_MIN)) {
          const scenes = await call("L2", { family, atoms: nextAtoms.map(payload), scenes: bucket.scenes.map(payload) }, (output) => {
            const result = list(object(output, ["items"]).items, MAX_SCENES, (item) => doc(item));
            if (!result.length) throw new Error();
            return result;
          });
          await commit((state) => {
            const familyBucket = state.buckets[family];
            if (familyBucket.epoch !== bucket.epoch) throw stale();
            familyBucket.scenes = scenes;
            familyBucket.integrated = nextAtoms[nextAtoms.length - 1].index;
            familyBucket.epoch++;
          });
          changed = true;
        }
        const summary = (await this.read(scope))!.buckets[family];
        if (summary.scenes.length && summary.integrated > summary.distilled && (force || summary.integrated - summary.distilled >= L3_MIN)) {
          const profile = await call("L3", { family, scenes: summary.scenes.map(payload), profile: summary.profile && payload(summary.profile) }, (output) => {
            const { profile } = object(output, ["profile"]);
            return profile === null ? null : doc(profile);
          });
          await commit((state) => {
            const familyBucket = state.buckets[family];
            if (familyBucket.epoch !== summary.epoch) throw stale();
            familyBucket.profile = profile;
            familyBucket.distilled = familyBucket.integrated;
            familyBucket.epoch++;
          });
          changed = true;
        }
      }
      if (changed) { stats.error = null; stats.completed = Date.now(); }
      return changed;
    } catch (error) {
      const safe = signal.aborted ? new MemoryError("蒸馏已取消，已保留完成的阶段结果。") : error instanceof MemoryError ? error : new MemoryError("蒸馏未完成，已保留待处理任务。");
      if (stats && !this.global.signal.aborted) stats.error = safe.message;
      throw safe;
    } finally {
      if (stats) stats.stage = null;
      if (this.running === token) this.running = undefined;
    }
  }

  view(scope: Workspace, session: string, state?: State): Omit<PipelineView, "providers"> {
    const entry = state?.sessions[session];
    const stats = this.stats.get(this.key(scope, session));
    return { mode: entry?.mode ?? "off", revision: entry?.generation ?? null, route: entry?.route ?? null,
      recall: entry?.recall ?? false, captured: entry?.captured.length ?? 0, pending: entry ? pending(entry).length : 0,
      threshold: entry ? threshold(entry) : 1, lookups: stats?.lookups ?? 0, hits: stats?.hits ?? 0, injected: stats?.entries ?? 0,
      running: this.readiness(scope, session), stage: stats?.stage ?? null, lastSuccess: stats?.completed || null, issue: stats?.error ?? null,
      families: allowed(entry?.mode ?? "off").map((family) => {
        const bucket = state!.buckets[family];
        return { family, records: bucket.atoms.length, scenes: bucket.scenes.length, profiles: Number(!!bucket.profile) };
      }) };
  }

  summary(scope: Workspace, session: string, state?: State): string {
    const entry = state?.sessions[session];
    if (!entry) return "自动记忆已关闭。本会话尚未授权。";
    const stats = this.instrumentation(scope, session);
    const buckets = allowed(entry.mode).map((family) => {
      const bucket = state!.buckets[family];
      return `${MODE_LABEL[family]} · L1 ${bucket.atoms.length} 条（上次整合后新增 ${bucket.count - bucket.integrated} 条），L2 ${bucket.scenes.length} 条，L3 ${bucket.profile ? 1 : 0} 条`;
    });
    return [`自动记忆 · ${MODE_LABEL[entry.mode]}，召回${entry.recall ? "已开启" : "已关闭"}。`,
      `L0 已捕获 ${entry.captured.length} 个片段，待处理 ${pending(entry).length} 个，触发阈值为 ${threshold(entry)}。`, ...buckets,
      `本次服务启动后，构建提示词时命中 ${stats.hits}/${stats.lookups} 次，选中 ${stats.entries} 个记忆片段。`,
      stats.stage ? `正在执行 ${stats.stage}。` : "", stats.completed ? `上次成功时间为 ${new Date(stats.completed).toLocaleString("zh-CN")}。` : "", stats.error ?? ""].filter(Boolean).join("\n");
  }
}

export function preview(document: Document): string { return `${document.title} · ${clip(document.body, 260)}`; }

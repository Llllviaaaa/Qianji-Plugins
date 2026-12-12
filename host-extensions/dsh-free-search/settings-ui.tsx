import { useRef, useState } from "react";
import { Button } from "@qianji/client-primitives";
import { DATE_ENGINES, ENGINES, ENGINE_IDS, EXACT_DATE_ENGINES, KEY_ENV, REQUIRES_KEY, SAFE_ENGINES, type Engine, type SearchMode, type StatusSnapshot } from "./model.ts";
import { moveEngine } from "./entry.ts";

const credentialLabels = { "not-required": "免凭据", configured: "凭据已就绪", missing: "缺少凭据", optional: "匿名档" };
const fmt = new Intl.DateTimeFormat("zh-CN", { timeStyle: "medium" });

export function EngineBadge({ mode }: { mode: SearchMode }) {
  const badge = mode === "auto" ? "AUTO" : mode === "multi" ? "MULTI" : REQUIRES_KEY.includes(mode) ? "API KEY" : "FREE";
  return <span className="fs-badge" data-badge={badge}>{badge}</span>;
}

export function EngineList({ allowed, toggle }: { allowed: Engine[]; toggle: (engine: Engine) => void }) {
  const [filter, setFilter] = useState("");
  const visible = ENGINE_IDS.filter((id) => (id + " " + ENGINES[id]).toLowerCase().includes(filter.trim().toLowerCase()));
  return <>
    <div className="fs-heading">
      <h3>全局启用的搜索引擎</h3>
      <input type="search" placeholder="输入引擎名过滤…" aria-label="过滤引擎" value={filter} onChange={(event) => setFilter(event.currentTarget.value)} />
    </div>
    <div className="fs-engines">
      {visible.map((id) => <label className="fs-check" key={id}>
        <input type="checkbox" checked={allowed.includes(id)} onChange={() => toggle(id)} />
        {ENGINES[id]} <EngineBadge mode={id} />
      </label>)}
      {visible.length === 0 && <p className="fs-note">没有匹配的引擎</p>}
    </div>
  </>;
}

export function PriorityList({ order, change }: { order: Engine[]; change: (next: Engine[]) => void }) {
  const dragged = useRef<Engine | null>(null);
  function move(id: Engine, to: number) {
    change(moveEngine(order, id, to));
  }
  return <>
    <div className="fs-heading">
      <h3>全局回退优先级</h3>
      <Button type="button" variant="ghost" size="sm" onClick={() => change(ENGINE_IDS.filter((id) => order.includes(id)))}>恢复默认顺序</Button>
    </div>
    <p className="fs-note">拖动行，或输入目标序号后按回车。Auto 按顺序尝试，Multi 按顺序选取引擎。</p>
    <ol className="fs-rank">
      {order.map((id, index) => <li key={id} draggable
        onDragStart={() => { dragged.current = id; }}
        onDragEnd={() => { dragged.current = null; }}
        onDragOver={(event: Pick<DragEvent, "preventDefault">) => { if (dragged.current) event.preventDefault(); }}
        onDrop={(event: Pick<DragEvent, "preventDefault">) => {
          event.preventDefault();
          if (dragged.current) move(dragged.current, index);
          dragged.current = null;
        }}>
        <span aria-hidden>⠿</span>
        <input type="number" min={1} max={order.length} aria-label={ENGINES[id] + " 优先级"} key={index} defaultValue={index + 1}
          onBlur={(event) => { event.currentTarget.value = String(index + 1); }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            const rank = event.currentTarget.valueAsNumber;
            event.currentTarget.value = String(index + 1);
            move(id, rank - 1);
          }} />
        <strong>{ENGINES[id]}</strong>
        <EngineBadge mode={id} />
        <button type="button" aria-label={"上移 " + ENGINES[id]} disabled={!index} onClick={() => move(id, index - 1)}>↑</button>
        <button type="button" aria-label={"下移 " + ENGINES[id]} disabled={index === order.length - 1} onClick={() => move(id, index + 1)}>↓</button>
      </li>)}
    </ol>
  </>;
}

export function Diagnostics({ status }: { status?: StatusSnapshot }) {
  return <>
    <p className="fs-note">凭据由系统环境变量提供。此处仅查看本次运行状态，不会发起搜索。</p>
    <ul className="fs-diagnostics">{status?.engines.map((row) => {
      const id = row.id;
      const last = row.last === "ok" ? "上次成功" : row.last === "error" ? "上次失败" : row.last === "empty" ? "上次无结果" : "未探测";
      return <li key={id}>
        <strong>{ENGINES[id]}</strong>
        <span>{!row.enabled ? "未启用" : row.cooldownUntil && row.cooldownUntil > Date.now() ? "冷却至 " + fmt.format(row.cooldownUntil) : last}</span>
        <small>{credentialLabels[row.credential]}{KEY_ENV[id] ? " · " + KEY_ENV[id] : ""}</small>
        <small>{SAFE_ENGINES.includes(id) ? "安全搜索 · " : ""}{EXACT_DATE_ENGINES.includes(id) ? "起始日期" : DATE_ENGINES.includes(id) ? "固定时间档" : "无时间筛选"}</small>
      </li>;
    })}</ul>
  </>;
}

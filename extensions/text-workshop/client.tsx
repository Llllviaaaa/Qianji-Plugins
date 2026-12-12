import { useMemo, useState } from "react";
import { ArrowUpDown, Braces, Copy, ListFilter, TextCursorInput, Undo2 } from "lucide-react";
import type { Context } from "@deepseek-ai/cordis";
import { openWorkbenchTab, showToast } from "@qianji/client";

export const name = "text-workshop-client";
export const inject = ["slots", "menuService", "styles"];
const ID = "text-workshop";
const modes = [
  ["clean", "清理空行", ListFilter],
  ["unique", "逐行去重", ListFilter],
  ["sort", "自然排序", ArrowUpDown],
  ["format", "格式化 JSON", Braces],
  ["compact", "压缩 JSON", Braces],
] as const;
type Mode = typeof modes[number][0];

function reflowJson(text: string, pretty: boolean) {
  // Validate syntax only. Re-serializing would round long IDs and drop duplicate keys.
  JSON.parse(text);
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g) ?? [];
  if (!pretty) return tokens.join("");
  let depth = 0;
  let out = "";
  const indent = () => "\n" + "  ".repeat(Math.min(depth, 80));
  for (const [i, token] of tokens.entries()) {
    const prev = tokens[i - 1];
    if (token === "}" || token === "]") {
      depth -= 1;
      if (prev !== "{" && prev !== "[") out += indent();
    } else if (prev === "{" || prev === "[" || prev === ",") {
      out += indent();
    }
    out += token === ":" ? ": " : token;
    if (token === "{" || token === "[") depth += 1;
  }
  return out;
}

export function transformText(text: string, mode: Mode) {
  if (!text) return "";
  if (mode === "format" || mode === "compact") {
    return reflowJson(text, mode === "format");
  }
  const lines = text.split(/\r?\n/);
  if (mode === "clean") return lines.map((line) => line.trim()).filter(Boolean).join("\n");
  if (mode === "unique") return [...new Set(lines)].join("\n");
  return lines.sort(new Intl.Collator("zh-CN", { numeric: true }).compare).join("\n");
}

function count(text: string) {
  return (text ? text.split("\n").length : 0) + " 行 · " + Array.from(text).length + " 字符";
}

function Workshop() {
  const [text, setText] = useState("");
  const [mode, setMode] = useState<Mode>("clean");
  const [undo, setUndo] = useState<string | null>(null);
  const result = useMemo(() => {
    try {
      return { value: transformText(text, mode), error: "" };
    } catch (error) {
      const position = /position (\d+)/.exec(String(error))?.[1];
      return { value: "", error: position ? "JSON 格式错误，请检查第 " + (Number(position) + 1) + " 个字符附近" : "无法解析 JSON，请检查引号、逗号和括号" };
    }
  }, [text, mode]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(result.value);
      showToast("已复制处理结果", "info");
    } catch {
      showToast("复制失败，请选中结果后手动复制", "error");
    }
  };
  return (
    <section className="workshop" data-testid="text-workshop-panel" aria-label="文本工坊">
      <div className="heading"><TextCursorInput size={18} /><strong>文本工坊</strong><span>仅本机处理</span></div>
      <div className="choices" role="group" aria-label="文本处理方式">
        {modes.map(([id, label, Icon]) => (
          <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)}>
            <Icon size={13} />{label}
          </button>
        ))}
      </div>
      <div className="heading"><strong>原文</strong><span>{count(text)}</span>
        {undo !== null && <button type="button" onClick={() => { setText(undo); setUndo(null); }}><Undo2 size={13} />撤销替换</button>}
      </div>
      <textarea aria-label="原文" placeholder="粘贴一段文本或 JSON" spellCheck={false} value={text}
        onChange={(event) => { setText(event.target.value); setUndo(null); }} />
      <div className="heading"><strong>处理结果</strong><span>{result.error ? "需要检查原文" : count(result.value)}</span></div>
      {result.error && <div role="alert">{result.error}</div>}
      <textarea readOnly aria-label="处理结果" value={result.value} placeholder="处理结果会显示在这里" />
      <div className="actions">
        <button type="button" disabled={!result.value || result.value === text} onClick={() => {
          setUndo(text);
          setText(result.value);
        }}>替换原文</button>
        <button type="button" className="primary" disabled={!result.value} onClick={() => void copy()}>
          <Copy size={14} />复制结果
        </button>
      </div>
    </section>
  );
}

const css = `
.workshop { display:flex; flex-direction:column; gap:12px; height:100%; min-width:0; overflow:auto;
  box-sizing:border-box; padding:16px; font:13px/1.5 var(--qj-font-sans); color:var(--qj-text-primary) }
.heading,.choices,.actions,button { display:flex; align-items:center; gap:7px; flex-wrap:wrap }
.heading span { margin-left:auto; font-size:12px; color:var(--qj-text-secondary) }
.heading:first-child strong { font-size:16px }
.actions { justify-content:flex-end }
button { min-height:30px; border-radius:var(--qj-radius-sm); padding:5px 10px; background:var(--qj-bg-subtle);
  color:inherit; font:inherit; font-size:12px; cursor:pointer }
button[aria-pressed="true"] { color:var(--qj-brand-primary); background:var(--qj-brand-soft); font-weight:600 }
button.primary { background:var(--qj-brand-primary); color:var(--qj-brand-contrast) }
button:hover:not(:disabled) { box-shadow:inset 0 0 0 1px var(--qj-border-strong) }
button:disabled { opacity:.5; cursor:default }
textarea { box-sizing:border-box; width:100%; min-height:105px; flex:1 1 180px; resize:none;
  border:1px solid var(--qj-border-default); border-radius:var(--qj-radius-md); color:inherit;
  background:var(--qj-bg-surface); padding:12px; font:13px/1.65 var(--qj-font-mono) }
textarea:read-only { background:var(--qj-bg-subtle) }
textarea:focus, button:focus-visible { outline:2px solid var(--qj-brand-primary); outline-offset:1px }
[role="alert"] { color:var(--qj-status-danger); font-size:12px }
`;

export function apply(ctx: Context) {
  ctx.styles.inject(css, ID);
  ctx.slots.register("workbench.panes", {
    id: ID, key: ID, meta: { label: "文本工坊", icon: <TextCursorInput size={14} /> },
    component: Workshop,
  });
  ctx.menuService.register({
    id: ID + "-open", location: "menubar.tools", label: "文本工坊", onSelect: () => openWorkbenchTab(ID),
  });
}

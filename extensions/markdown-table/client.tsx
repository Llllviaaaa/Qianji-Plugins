import { useMemo, useState } from "react";
import { Copy } from "lucide-react";
import type { Context } from "@deepseek-ai/cordis";
import { openWorkbenchTab, showToast } from "@qianji/client";
import { convert, type Delimiter } from "./table";

export const name = "markdown-table-client";
export const inject = ["slots", "menuService", "styles"];
const ID = "markdown-table";
const EXAMPLE = `栏目,稿件,进度
手记,雨后的山径,已校对
访谈,陶艺工作室,排版中
专栏,城市拾光,待配图`;

function TableIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18M3 14.5h18M10 9v11" />
    </svg>
  );
}

function TablePanel() {
  const [source, setSource] = useState("");
  const [delimiter, setDelimiter] = useState<Delimiter>("auto");
  const [header, setHeader] = useState(true);
  const [raw, setRaw] = useState(false);
  const { result, error } = useMemo(() => {
    if (!source.trim()) return {};
    try { return { result: convert(source, delimiter, header) }; }
    catch (cause) { return { error: cause instanceof Error ? cause.message : "请检查表格格式。" }; }
  }, [source, delimiter, header]);
  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.markdown);
      showToast("已复制 Markdown 表格", "info");
    } catch {
      setRaw(true);
      showToast("无法写入剪贴板，请选中下方源码手动复制。", "error");
    }
  };
  return (
    <section className="converter" aria-label="表格转换器">
      <div className="row title"><TableIcon size={18} /><strong>表格转换器</strong><small>仅本机处理</small></div>
      <div className="row">
        <label htmlFor="mt-source">原始数据</label>
        {!source && <button type="button" onClick={() => {
          setSource(EXAMPLE); setDelimiter("auto"); setHeader(true); setRaw(false);
        }}>填入示例</button>}
        <select aria-label="分隔符" value={delimiter} onChange={(e) => setDelimiter(e.target.value as Delimiter)}>
          <option value="auto">自动识别</option>
          <option value=",">逗号 CSV</option>
          <option value={"\t"}>制表符 TSV</option>
        </select>
      </div>
      <textarea id="mt-source" value={source} spellCheck={false} onChange={(e) => setSource(e.target.value)}
        placeholder="从 Excel 复制多列单元格，或在此粘贴 CSV 文本" />
      <div className="row settings">
        <label><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />第一行作为表头</label>
        {result && <small role="status">{result.delimiter === "," ? "CSV" : "TSV"} · {result.data.length} 行数据 · {result.headers.length} 列</small>}
      </div>
      <div className="row">
        <button type="button" aria-pressed={!raw} onClick={() => setRaw(false)}>表格预览</button>
        <button type="button" aria-pressed={raw} onClick={() => setRaw(true)}>源码</button>
        <button type="button" className="copy" disabled={!result} onClick={() => void copy()}>
          <Copy size={14} />复制 Markdown
        </button>
      </div>
      {error ? <p role="alert">{error}</p>
        : !result ? <div className="hint">粘贴数据后，这里会显示转换结果</div>
        : raw ? <textarea readOnly aria-label="Markdown 源码" value={result.markdown} spellCheck={false} />
        : <div className="preview" tabIndex={0} role="region" aria-label="表格预览">
            <table>
              <thead><tr>{result.headers.map((value, index) => <th key={index}>{value}</th>)}</tr></thead>
              <tbody>{result.data.slice(0, 100).map((row, index) =>
                <tr key={index}>{row.map((value, col) => <td key={col}>{value}</td>)}</tr>)}</tbody>
            </table>
            {result.data.length > 100 && <p>仅预览前 100 行，复制和源码包含所有数据。</p>}
          </div>}
    </section>
  );
}

const css = `
.converter { box-sizing:border-box; display:flex; flex-direction:column; gap:12px; padding:16px;
  width:100%; height:100%; min-width:0; overflow:auto; color:var(--qj-text-primary); font:13px/1.55 var(--qj-font-sans) }
.row,button,label { display:flex; align-items:center; gap:7px; flex-wrap:wrap }
.title { font-size:16px; margin-bottom:3px }
.title svg { color:var(--qj-brand-primary) }
small { color:var(--qj-text-secondary); font-size:12px }
small,select,.copy { margin-left:auto }
button,select { border:1px solid transparent; border-radius:var(--qj-radius-sm); padding:5px 9px; color:inherit;
  background:var(--qj-bg-subtle); font:inherit; font-size:12px; cursor:pointer; min-height:30px }
input { margin:0; accent-color:var(--qj-brand-primary) }
button[aria-pressed="true"] { background:var(--qj-brand-soft); color:var(--qj-brand-primary); font-weight:600 }
.copy { color:var(--qj-brand-contrast); background:var(--qj-brand-primary) }
button:disabled { opacity:.5; cursor:default }
button:hover:not(:disabled),select:hover { border-color:var(--qj-border-strong) }
textarea,.preview,.hint { box-sizing:border-box; flex:1 1 160px; width:100%; min-height:110px; overflow:auto;
  border:1px solid var(--qj-border-default); border-radius:var(--qj-radius-md); background:var(--qj-bg-surface); color:inherit }
textarea { resize:none; font:13px/1.65 var(--qj-font-mono); padding:12px; tab-size:4 }
.hint { background:var(--qj-bg-subtle); display:grid; place-items:center; color:var(--qj-text-secondary); padding:10px }
:focus-visible { outline:2px solid var(--qj-brand-primary); outline-offset:1px }
table { width:100%; border-spacing:0; font:inherit; color:inherit }
td,th { min-width:4em; max-width:28em; padding:9px 11px; border-bottom:1px solid var(--qj-border-subtle);
  text-align:left; white-space:pre-wrap; overflow-wrap:anywhere; vertical-align:top }
th { position:sticky; top:0; background:var(--qj-bg-subtle); font-weight:600 }
tbody tr:hover { background:var(--qj-bg-hover) }
p { margin:0; padding:10px; font-size:12px }
[role="alert"] { color:var(--qj-status-danger) }
`;

export function apply(ctx: Context) {
  ctx.styles.inject(css, ID);
  ctx.slots.register("workbench.panes", {
    id: ID, key: ID, meta: { label: "表格转换器", icon: <TableIcon size={14} /> },
    component: TablePanel,
  });
  ctx.menuService.register({
    id: ID + "-open", location: "menubar.tools", label: "表格转换器", onSelect: () => openWorkbenchTab(ID),
  });
}

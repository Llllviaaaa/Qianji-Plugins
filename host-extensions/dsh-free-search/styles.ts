export const STYLES = `
.fs-stage { max-width: 930px; margin: 0 auto; padding: clamp(14px, 3vw, 34px); }
.fs-stage-header, .fs-heading, .fs-footer, .fs-picker button, .fs-check, .fs-rank li {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
}
.fs-stage-header, .fs-heading { justify-content: space-between; }
.fs-stage-header { margin-bottom: 18px; }
.fs-stage-header h1 { margin: 0; font-size: 21px; font-weight: 600; }
.fs-stage-header button, .fs-rail button, .fs-rank button, .fs-picker button {
  border: 0; border-radius: var(--qj-radius-sm); background: transparent; color: inherit; font: inherit; cursor: pointer;
}
.fs-stage-header button { padding: 5px 9px; color: var(--qj-text-secondary); font-size: 12px; }
.fs-stage-header button:hover, .fs-rank button:hover, .fs-rail button:hover, .fs-picker button:hover { background: var(--qj-bg-hover); }
.fs-container { container: search / inline-size; }
.fs-desk { display: grid; gap: 24px; grid-template-columns: minmax(0,1fr) 112px; color: var(--qj-text-primary); font: 13px/1.55 var(--qj-font-sans); }
.fs-body { min-width: 0; grid-column: 1; grid-row: 1; }
.fs-rail { grid-column: 2; align-self: start; position: sticky; top: 26px; display: grid; gap: 2px; }
.fs-rail button { padding: 7px 8px; display: flex; align-items: center; gap: 7px; text-align: left; color: var(--qj-text-secondary); }
.fs-rail button::before { content: ""; width: 5px; height: 5px; border-radius: 50%; background: var(--qj-border-strong); }
.fs-rail button[aria-current] { color: var(--qj-brand-primary); }
.fs-rail button[aria-current]::before { background: currentColor; }
@container search (max-width: 645px) {
  .fs-desk { display: block; }
  .fs-rail { display: flex; flex-wrap: wrap; position: static; margin-bottom: 8px; gap: 2px; }
  .fs-rail button { padding: 5px; font-size: 12px; }
  .fs-rail button::before { display: none; }
}
.fs-section { display: grid; gap: 12px; min-width: 0; padding-block: 18px; border-bottom: 1px solid var(--qj-border-subtle); scroll-margin-top: 12px; }
.fs-stack { display: grid; gap: 12px; min-width: 0; }
.fs-stack .fs-section:first-child { padding-top: 0; }
.fs-section[data-dsh-section="behavior"] { border-bottom: 0; }
.fs-section h3 { margin: 0; font-size: 14px; font-weight: 600; }
.fs-section :is(label,fieldset) { min-width: 0; }
.fs-section label:not(.fs-check) { display: grid; gap: 6px; }
.fs-grid, .fs-engines { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,220px),1fr)); gap: 10px 16px; }
.fs-check { cursor: pointer; gap: 6px; }
.fs-check input { accent-color: var(--qj-brand-primary); margin: 0; }
.fs-engines .fs-check { min-height: 26px; }
.fs-engines .fs-check .fs-badge { margin-inline-start: 2px; }
.fs-badge { display: inline-flex; align-items: center; padding: 2px 6px; border-radius: 5px; font-size: 10px; font-weight: 600;
  color: var(--qj-brand-primary); background: color-mix(in srgb,currentColor 10%,transparent); }
.fs-badge[data-badge="FREE"] { color: var(--qj-status-success); }
.fs-badge[data-badge="API KEY"], .fs-dirty { color: var(--qj-status-warning); }
.fs-badge[data-badge="MULTI"] { color: var(--qj-status-info); }
.fs-heading .fs-badge { margin-right: auto; }
.fs-heading input { max-width: min(100%,195px); }
.fs-desk :is(select, input:not([type=checkbox])) {
  box-sizing: border-box; min-width: 0; padding: 7px 9px; border: 1px solid var(--qj-border-default);
  border-radius: var(--qj-radius-sm); background: var(--qj-bg-surface); color: inherit; font: inherit;
}
.fs-desk :is(button,input,select):focus-visible, .fs-picker button:focus-visible { outline: 2px solid var(--qj-brand-primary); outline-offset: 1px; }
.fs-note, .fs-diagnostics small, .fs-picker small, .fs-url { margin: 0; font-size: 12px; color: var(--qj-text-secondary); }
.fs-rank, .fs-diagnostics { list-style: none; margin: 0; padding: 0; }
.fs-rank li { padding: 5px; cursor: grab; border-radius: var(--qj-radius-sm); }
.fs-rank li:hover { background: var(--qj-bg-subtle); }
.fs-rank li > span:first-child { color: var(--qj-text-muted); }
.fs-rank .fs-badge { margin-right: auto; }
.fs-rank li input[type=number] { width: 54px; padding: 3px 4px; }
.fs-rank button { padding: 3px 7px; }
.fs-rank button:disabled { opacity: .4; cursor: default; }
.fs-diagnostics li { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 4px 10px; padding-block: 8px; overflow-wrap: anywhere; }
.fs-diagnostics li + li { border-top: 1px solid var(--qj-border-subtle); }
.fs-diagnostics li :nth-child(even) { text-align: right; }
.fs-footer { justify-content: flex-end; position: sticky; bottom: 0; padding: 10px 0; background: var(--qj-bg-surface); border-top: 1px solid var(--qj-border-subtle); z-index: 1; }
@container search (max-width: 360px) {
  .fs-rank li { flex-wrap: nowrap; padding-inline: 0; gap: 4px; }
  .fs-rank li strong { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .fs-rank li input[type=number] { width: 46px; }
  .fs-rank li .fs-badge { display: none; }
  .fs-rank li button { flex: none; }
  .fs-footer { justify-content: start; gap: 4px; }
  .fs-diagnostics li { grid-template-columns: minmax(0,1fr); }
  .fs-diagnostics li > :nth-child(even) { text-align: left; }
}
.fs-footer p { flex: 1 1 100%; margin: 0; color: var(--qj-status-warning); }
.fs-results ol { padding-left: 22px; }
.fs-results li { padding-block: 8px; border-top: 1px solid var(--qj-border-subtle); overflow-wrap: anywhere; }
.fs-results li p { margin-block: 3px; }
.fs-picker { display: grid; gap: 3px; max-height: 50vh; overflow: auto; padding: 3px; }
.fs-picker button { width: 100%; text-align: left; line-height: 1.5; padding: 8px 10px; }
.fs-picker button strong { font-size: 13px; font-weight: 500; }
.fs-picker button small { margin-left: auto; }
.fs-picker button[aria-current=true] { background: var(--qj-brand-soft); color: var(--qj-brand-primary); }
`;

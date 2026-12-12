export const STYLES = `
.rw-entry, .rw-editor-form { display: grid; gap: 12px; min-width: 0; pointer-events: auto; color: var(--qj-text-primary); font: 13px/1.5 var(--qj-font-sans); }
.rw-entry h3 { margin: 0 auto 0 0; font-size: 14px; }
.rw-entry :is(textarea, select, input) {
  box-sizing: border-box; width: 100%; min-width: 0; color: var(--qj-text-primary);
  background: var(--qj-bg-surface); border: 1px solid var(--qj-border-default);
  border-radius: var(--qj-radius-sm); padding: 7px 10px; font: inherit;
}
.rw-entry textarea { resize: vertical; font: 12px/1.6 var(--qj-font-mono); }
.rw-entry :is(textarea, select, input, button, summary):focus-visible { outline: 2px solid var(--qj-brand-primary); outline-offset: 1px; }
.rw-entry .rw-label { font-size: 12px; margin: 0; color: var(--qj-text-secondary); }
.rw-list, .rw-configured { list-style: none; margin: 0; padding: 2px; border: 1px solid var(--qj-border-subtle); border-radius: var(--qj-radius-md); }
.rw-list { max-height: min(16vh, 175px); overflow-y: auto; }
.rw-configured li, .rw-list button {
  display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 8px 10px;
  color: inherit; background: transparent; overflow-wrap: anywhere;
}
.rw-configured li + li { border-top: 1px solid var(--qj-border-subtle); }
.rw-configured li > svg, .rw-list button svg { color: var(--qj-text-secondary); }
.rw-target-name { flex: 1 1 12em; min-width: 0; display: grid; }
.rw-configured code { font: 12px/1.6 var(--qj-font-mono); color: var(--qj-text-secondary); }
.rw-list button { width: 100%; text-align: start; font: inherit; border: 0; cursor: pointer; border-radius: var(--qj-radius-sm); }
.rw-list button:hover { background: var(--qj-bg-hover); }
.rw-list button[aria-pressed=true] { background: var(--qj-brand-soft); }
.rw-list button[aria-pressed=true]::after { content: "✓"; margin-inline-start: auto; color: var(--qj-brand-primary); }
.rw-editor-form { container: host-form / inline-size; }
.rw-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
@container host-form (min-width: 440px) {
  .rw-grid { grid-template-columns: minmax(0, 3fr) minmax(86px, 1fr) minmax(0, 2fr); }
  .rw-grid label:last-child { grid-column: 1 / -1; }
}
.rw-grid label { display: grid; gap: 4px; }
.rw-editor-form, .rw-message-box { padding: 16px; border-radius: var(--qj-radius-md); background: var(--qj-bg-subtle); }
.rw-message-box { color: var(--qj-text-secondary); margin: 0; }
.rw-advanced { border-top: 1px solid var(--qj-border-subtle); padding-top: 12px; }
.rw-advanced summary { cursor: pointer; color: var(--qj-text-secondary); }
.rw-advanced .rw-entry { padding-top: 10px; }
.rw-shell {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: auto;
  color: var(--qj-text-primary);
  background: var(--qj-bg-surface);
  font: 13px/1.5 var(--qj-font-sans);
}
.rw-header, .rw-heading, .rw-badge, .rw-controls, .rw-actions, .rw-tools, .rw-endpoint {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
.rw-header {
  padding: 14px 12px 10px;
  justify-content: space-between;
  border-bottom: 1px solid var(--qj-border-default);
}
.rw-heading h2 { margin: 0; font-size: 14px; font-weight: 650; }
.rw-heading svg { color: var(--qj-brand-primary); }
.rw-badge, .rw-note, .rw-caption { font-size: 12px; color: var(--qj-text-secondary); }
.rw-setup { padding: 10px 12px; }
.rw-setup label { display: block; font-weight: 600; margin-bottom: 4px; }
.rw-controls select {
  flex: 1 1 11em;
  min-width: 0;
  max-width: 100%;
  cursor: pointer;
}
.rw-shell button, .rw-shell select, .rw-shell input[type=search] {
  padding: 4px 8px;
  border-radius: var(--qj-radius-sm);
  border: 1px solid var(--qj-border-default);
  text-align: start;
  background: var(--qj-bg-surface);
  color: inherit;
  font: inherit;
}
.rw-shell button { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; }
.rw-shell button:disabled { opacity: .55; cursor: default; }
.rw-shell button:hover:not(:disabled) { background: var(--qj-bg-hover); }
.rw-shell .rw-primary { background: var(--qj-brand-soft); border-color: var(--qj-border-strong); font-weight: 650; }
.rw-shell :is(button, select, input, summary, [tabindex]):focus-visible { outline: 2px solid var(--qj-brand-primary); outline-offset: 1px; }
.rw-note, .rw-empty p { margin: 6px 0 0; }
.rw-actions { margin-top: 8px; }
.rw-empty { color: var(--qj-text-secondary); }
.rw-view > .rw-empty, .rw-message, .rw-error { margin: 6px 12px; }
.rw-error { color: var(--qj-status-danger); border-inline-start: 2px solid currentColor; padding-inline-start: 8px; }
.rw-message { color: var(--qj-text-secondary); }
.rw-location {
  padding: 7px 10px;
  margin: 0 12px;
  border-inline-start: 3px solid var(--qj-brand-primary);
  background: var(--qj-bg-subtle);
}
.rw-endpoint { color: var(--qj-text-secondary); font-size: 11px; justify-content: space-between; }
.rw-endpoint span:first-child { font-weight: 650; overflow-wrap: anywhere; }
.rw-location code { display: block; text-align: left; overflow-wrap: anywhere; font: 12px/1.5 var(--qj-font-mono); }
.rw-tools { padding: 8px 12px; }
.rw-view { min-width: 0; min-height: 9em; display: flex; flex-direction: column; flex: 1; }
.rw-caption { margin: 0; padding: 4px 12px; border-bottom: 1px solid var(--qj-border-default); }
.rw-entries { margin: 0; list-style: none; padding: 2px 12px 10px; overflow: auto; }
.rw-shell .rw-row {
  box-sizing: border-box;
  display: grid;
  align-items: center;
  grid-template-columns: 16px minmax(0, 1fr) auto;
  gap: 8px;
  width: 100%;
  min-height: 32px;
  padding: 5px 4px;
  border: 0;
  border-bottom: 1px solid var(--qj-border-subtle);
  border-radius: 0;
}
.rw-row:focus-visible { outline-offset: -2px; }
.rw-row svg { color: var(--qj-text-secondary); }
.rw-filename { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rw-inactive { color: var(--qj-text-secondary); }
.rw-shell { container: workspace / inline-size; }
.rw-workspace { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; margin: 0 12px 12px; }
@container workspace (min-width: 540px) {
  .rw-workspace { grid-template-columns: minmax(150px, 1fr) minmax(0, 2fr); }
}
.rw-explorer, .rw-editor, .rw-search {
  min-width: 0;
  border: 1px solid var(--qj-border-default);
  border-radius: var(--qj-radius-sm);
  overflow: hidden;
}
.rw-explorer { max-height: 26rem; overflow: auto; }
.rw-explorer .rw-caption, .rw-filebar { background: var(--qj-bg-subtle); }
.rw-explorer .rw-caption, .rw-filebar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  min-height: 25px;
  overflow-wrap: anywhere;
}
.rw-filebar button { margin-inline-start: auto; }
.rw-editor > .rw-empty { padding: 0 8px; }
.rw-branch { margin: 0 0 0 8px; padding: 0 0 0 7px; list-style: none; border-inline-start: 1px solid var(--qj-border-subtle); }
.rw-row[aria-current=true] { background: var(--qj-brand-soft); }
.rw-search { margin: 0 12px 8px; padding: 8px; background: var(--qj-bg-subtle); }
.rw-search, .rw-workspace { flex-shrink: 0; }
.rw-search .rw-note { overflow-wrap: anywhere; }
.rw-scope + .rw-controls { margin-top: 6px; }
.rw-search input[type=search] { flex: 2 1 9em; min-width: 0; }
.rw-search select { min-width: 0; }
.rw-scope, .rw-search details, .rw-resultbar { display: block; margin-top: 6px; }
.rw-scope bdi, .rw-resultbar bdi { color: var(--qj-text-secondary); overflow-wrap: anywhere; }
.rw-search details label { display: block; }
.rw-search summary { cursor: pointer; }
.rw-resultbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.rw-results { margin: 0; list-style: none; padding: 0; max-height: 18rem; overflow: auto; }
.rw-hit { min-width: 0; }
.rw-hit > bdi { display: block; }
.rw-snippet { overflow: hidden; text-overflow: ellipsis; white-space: pre; color: var(--qj-text-secondary); font: 11px/1.4 var(--qj-font-mono); }
.rw-preview {
  display: flex;
  align-items: start;
  max-height: 34rem;
  overflow: auto;
  background: var(--qj-bg-surface);
  text-align: left;
}
.rw-preview pre { margin: 0; padding: 8px; font: 12px/1.6 var(--qj-font-mono); white-space: pre; tab-size: 4; }
.rw-gutter { position: sticky; left: 0; color: var(--qj-text-secondary); background: var(--qj-bg-subtle); text-align: end; user-select: none; }
.rw-target { background: var(--qj-brand-soft); outline: 1px solid var(--qj-brand-primary); }
`;

export const panelCss = `
.mn-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  --mn-gutter: clamp(14px, 3.5vw, 42px);
  min-width: 0;
  min-height: 0;
  background: var(--qj-bg-surface);
  color: var(--qj-text-primary);
  font: 13px/1.5 var(--qj-font-sans);
}
.mn-spine {
  flex: none;
  padding: 12px var(--mn-gutter);
  border-block-end: 1px solid var(--qj-border-default);
  background: var(--qj-bg-surface);
}
.mn-panel h2, .mn-panel h3, .mn-panel p, .mn-panel pre { margin: 0; }
.mn-panel h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 17px;
  font-weight: 650;
}
.mn-panel h3 { font-size: 14px; font-weight: 650; overflow-wrap: anywhere; }
.mn-scope, .mn-meta { color: var(--qj-text-secondary); font-size: 12px; }
.mn-spine .mn-scope { margin-block-start: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mn-main { flex: 1; min-height: 0; min-width: 0; overflow: auto; box-sizing: border-box; width: 100%; max-width: 1060px; padding: 16px var(--mn-gutter); align-content: start; }
.mn-nav { display: flex; align-items: center; gap: 16px; overflow-x: auto; flex: none; padding: 0 var(--mn-gutter); border-block-end: 1px solid var(--qj-border-default); scrollbar-width: thin; }
.mn-nav > * { flex: none; }
.mn-tab { white-space: nowrap; padding: 10px 1px 9px; background: transparent; cursor: pointer; border: none; border-block-end: 2px solid transparent; color: var(--qj-text-secondary); font: inherit; }
.mn-tab[aria-pressed="true"] { color: var(--qj-brand-primary); border-bottom-color: currentColor; font-weight: 650; }
.mn-tab:not([aria-pressed="true"]):hover { color: var(--qj-text-primary); }
.mn-save { font: 13px/1.5 var(--qj-font-sans); color: var(--qj-text-primary); overflow-wrap: anywhere; }
.mn-save p { margin: 0; }
.mn-turn { padding-block: 6px; font: 12px/1.5 var(--qj-font-sans); color: var(--qj-text-secondary); overflow-wrap: anywhere; }
.mn-turn summary { cursor: pointer; }
.mn-turn summary:hover { color: var(--qj-text-primary); }
.mn-turn .mn-actions { padding-block-start: 4px; }
.mn-turn button { white-space: normal; text-align: start; height: auto; }
.mn-field { display: grid; grid-template-columns: minmax(0, 1fr); gap: 5px; color: var(--qj-text-secondary); font-size: 12px; }
.mn-line > .qj-select-wrap, .mn-actions > .qj-select-wrap { flex: 0 1 170px; max-width: 100%; }
.mn-main > button, .mn-main .mn-flow > button { justify-self: start; }
.mn-main .mn-flow > button.mn-entry { justify-self: stretch; }
.mn-editor-actions { justify-content: end; }
.mn-save input, .mn-save select, .mn-panel select { max-width: 100%; min-width: 0; }
.mn-save .mn-error { color: var(--qj-status-danger); }
.mn-save .mn-textarea { min-height: 104px; max-height: 35vh; }
.mn-save .mn-textarea:focus-visible { outline: 2px solid var(--qj-brand-primary); outline-offset: 1px; }
.mn-panel .mn-receipt button { white-space: normal; height: auto; overflow-wrap: anywhere; text-align: start; }
.mn-panel .mn-group, .mn-panel .mn-receipt { margin: 0; min-inline-size: 0; padding: 8px; border: 1px solid var(--qj-border-default); border-radius: var(--qj-radius-sm); }
.mn-receipt summary { cursor: pointer; }
.mn-receipt > .mn-flow { margin-block-start: 8px; justify-items: start; }
.mn-textarea { box-sizing: border-box; width: 100%; resize: vertical; color: inherit; font: inherit; background: var(--qj-bg-subtle); border: 1px solid var(--qj-border-default); border-radius: var(--qj-radius-sm); padding: 8px; }
.mn-flow { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; min-width: 0; }
.mn-line, .mn-actions {
  display: flex;
  align-items: center;
  gap: 6px 10px;
  flex-wrap: wrap;
  min-width: 0;
}
.mn-line { justify-content: space-between; }
.mn-search { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; }
.mn-search input { width: 100%; min-width: 0; }
.mn-panel .mn-notice { padding: 12px; background: var(--qj-bg-subtle); border-radius: var(--qj-radius-sm); color: var(--qj-text-secondary); overflow-wrap: anywhere; }
.mn-panel .mn-error { color: var(--qj-status-danger); }
.mn-index { margin: 0; padding: 0; list-style: none; border-block-start: 1px solid var(--qj-border-default); }
.mn-entry {
  display: grid;
  gap: 4px;
  width: 100%;
  box-sizing: border-box;
  padding: 10px 8px;
  border: 0;
  border-block-end: 1px solid var(--qj-border-default);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.mn-entry:hover { background: var(--qj-bg-hover); }
.mn-panel :is(button, input, select, textarea, .mn-main):focus-visible {
  outline: 2px solid var(--qj-brand-primary);
  outline-offset: -2px;
}
.mn-entry-name { align-items: baseline; }
.mn-snippet { color: var(--qj-text-secondary); }
.mn-reader-meta { border-block-end: 1px solid var(--qj-border-default); padding-block-end: 10px; }
.mn-reader-meta code { font-family: var(--qj-font-mono); overflow-wrap: anywhere; }
.mn-panel .mn-notes {
  padding: 10px 12px;
  max-width: 76ch;
  border-inline-start: 2px solid var(--qj-border-strong);
  background: var(--qj-bg-subtle);
  font: 12px/1.65 var(--qj-font-mono);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
`;

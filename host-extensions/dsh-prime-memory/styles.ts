// Injected into Qianji's plugin scope, not into the host chrome.
export const STYLES = `
.pm-root {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  overflow: auto;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 12px;
  padding: 16px;
  background: var(--qj-bg-surface);
  color: var(--qj-text-primary);
  font: 13px/1.5 var(--qj-font-sans, system-ui), sans-serif;
  overflow-wrap: anywhere;
}
.pm-root :is(h2, h3, h4, p, ul) { margin: 0; }
.pm-root ul { list-style: none; padding: 0; }
.pm-header {
  border-block-end: 1px solid var(--qj-border-default);
  padding-block-end: 11px;
}
.pm-header .pm-line { justify-content: space-between; }
.pm-root h2, .pm-root h4 {
  display: flex;
  align-items: center;
  gap: 7px;
  font-weight: 650;
}
.pm-root h2 { font-size: 17px; }
.pm-root h4 { font-size: 13px; }
.pm-cwd, .pm-help, .pm-preview, .pm-tags { color: var(--qj-text-secondary); font-size: 12px; }
.pm-root .pm-cwd { margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pm-line, .pm-consent { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
.pm-consent { justify-content: space-between; }
.pm-button, .pm-stratum, .pm-link, .pm-record {
  box-sizing: border-box;
  color: var(--qj-text-primary);
  font: inherit;
  cursor: pointer;
}
.pm-button {
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  background: var(--qj-bg-surface);
  border: 1px solid var(--qj-border-default);
  border-radius: var(--qj-radius-sm, 6px);
  min-height: 29px;
  padding: 3px 8px;
  font-size: 12px;
}
.pm-button:hover:not(:disabled), .pm-link:hover:not(:disabled), .pm-record:hover:not(:disabled), .pm-stratum:hover:not(:disabled) {
  background: var(--qj-bg-hover);
}
.pm-button:focus-visible, .pm-root :is(button, input, select, textarea):focus-visible {
  outline: 2px solid var(--qj-brand-primary);
  outline-offset: 1px;
}
.pm-root button:disabled { opacity: .55; cursor: default; }
.pm-primary { border-color: var(--qj-brand-primary); background: var(--qj-brand-soft); font-weight: 650; }
.pm-danger { color: var(--qj-status-danger); }
.pm-error {
  padding: 8px 10px;
  border-inline-start: 3px solid var(--qj-status-danger);
  background: var(--qj-bg-subtle);
}
.pm-strata { display: flex; flex-direction: column; }
.pm-layer-mark {
  align-self: start;
  display: inline-block;
  min-width: 2.7em;
  padding: 1px 4px;
  border-radius: var(--qj-radius-sm, 6px);
  background: var(--qj-bg-subtle);
  color: var(--qj-text-primary);
  font-weight: 650;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.pm-stratum {
  --inset: 0px;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 8px;
  margin-inline-start: var(--inset);
  padding: 4px 8px;
  border: 0;
  border-block-start: 1px solid var(--qj-border-default);
  border-inline-start: 3px solid var(--qj-border-strong);
  background: transparent;
  text-align: start;
}
.pm-stratum[data-layer="L1"] { --inset: 6px; }
.pm-stratum[data-layer="L2"] { --inset: 12px; }
.pm-stratum[data-layer="L3"] { --inset: 18px; border-block-end: 1px solid var(--qj-border-default); }
.pm-stratum[aria-pressed="true"] {
  background: var(--qj-brand-soft);
  border-inline-start-color: var(--qj-brand-primary);
  font-weight: 650;
}
.pm-count { color: var(--qj-text-secondary); font-variant-numeric: tabular-nums; }
.pm-search { display: flex; gap: 6px; }
.pm-search input { flex: 1; }
.pm-root :is(input, select, textarea) {
  box-sizing: border-box;
  min-width: 0;
  width: 100%;
  padding: 6px 7px;
  background: var(--qj-bg-app);
  border: 1px solid var(--qj-border-strong);
  border-radius: var(--qj-radius-sm, 6px);
  color: var(--qj-text-primary);
  font: inherit;
}
.pm-root textarea { resize: vertical; }
.pm-results-head > span { flex: 1 1 auto; }
.pm-empty { padding: 12px; border: 1px dashed var(--qj-border-default); color: var(--qj-text-secondary); }
.pm-index li { border-block-start: 1px solid var(--qj-border-default); }
.pm-record {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 9px;
  width: 100%;
  padding: 9px 5px;
  border: 0;
  background: transparent;
  text-align: start;
}
.pm-record strong, .pm-record .pm-preview, .pm-record .pm-tags { display: block; }
.pm-tags { margin-block-start: 3px; }
.pm-sheet { display: flex; flex-direction: column; gap: 10px; }
.pm-sheet h3 { font-family: var(--qj-font-sans); font-size: 23px; font-weight: 600; line-height: 1.2; }
.pm-body {
  padding: 12px 0;
  border-block: 1px solid var(--qj-border-default);
  white-space: pre-wrap;
  line-height: 1.65;
}
.pm-fields {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 9px;
  margin: 0;
  padding: 0;
  border: 0;
}
.pm-fields label { display: grid; min-width: 0; gap: 4px; }
.pm-neighbors { display: flex; flex-direction: column; gap: 7px; margin-block-start: 8px; }
.pm-branch { border-inline-start: 2px solid var(--qj-border-strong); padding-inline-start: 9px; }
.pm-branch > strong { font-size: 12px; }
.pm-link-picker { padding: 8px; background: var(--qj-bg-subtle); }
.pm-link-list { max-height: 240px; overflow-y: auto; }
.pm-link-list .pm-line { padding-block: 3px; }
.pm-link-title { flex: 1; min-width: 0; }
.pm-link {
  display: flex;
  align-items: first baseline;
  gap: 7px;
  width: 100%;
  padding: 4px;
  border: 0;
  background: transparent;
  text-align: start;
}
.pm-link > span:not(.pm-layer-mark) { flex: 1; min-width: 0; }
`;

export const AUTOMATION_STYLES = `
.pm-memory-pill { display: inline-flex; align-items: center; justify-content: center; gap: 4px; border-radius: 999px; height: 24px; padding: 0 10px; cursor: pointer; font: 500 12px/20px var(--qj-font-sans); white-space: nowrap; border: 0; background: transparent; color: var(--qj-text-secondary); }
.pm-memory-pill:is(:hover, [aria-expanded="true"]) { background: var(--qj-bg-hover); }
.pm-memory-pill:focus-visible, .pm-automation :is(button, input, select):focus-visible { outline: 2px solid var(--qj-brand-primary); outline-offset: 1px; }
.pm-memory-pill:not([data-mode="off"]) { color: var(--qj-brand-primary); border: 1px solid color-mix(in srgb, var(--qj-brand-primary) 60%, transparent); background: color-mix(in srgb, var(--qj-bg-surface) 97%, var(--qj-brand-primary)); box-shadow: 0 0 12px color-mix(in srgb, var(--qj-brand-primary) 22%, transparent); }
.pm-explorer { height: 100%; width: 100%; min-width: 0; background: var(--qj-bg-surface); }
.pm-explorer .pm-root { padding: 20px clamp(14px, 4vw, 48px); max-width: 1100px; margin-inline: auto; }
.pm-explorer .pm-strata { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(140px, 100%), 1fr)); border: 1px solid var(--qj-border-default); border-radius: var(--qj-radius-md); overflow: hidden; }
.pm-explorer .pm-stratum { margin: 0; border: none; padding-block: 10px; }
.pm-explorer .pm-stratum[aria-pressed="true"] { color: var(--qj-brand-primary); }
.pm-mode-rail button[data-pending="true"] { color: var(--qj-brand-primary); background: var(--qj-brand-soft); }
.pm-settings-memory, .pm-settings-memory > * { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.pm-automation { display: grid; gap: 10px; box-sizing: border-box; min-width: min(280px, 78vw); max-width: min(415px, 82vw); max-height: min(70vh, 480px); overflow: auto; padding: 12px; color: var(--qj-text-primary); font: 13px/1.5 var(--qj-font-sans, system-ui), sans-serif; overflow-wrap: anywhere; }
.pm-automation header, .pm-memory-row { display: flex; align-items: center; gap: 8px; justify-content: space-between; }
.pm-automation header strong { flex: 1; }
.pm-automation p { margin: 0; color: var(--qj-text-secondary); }
.pm-mode-rail { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 3px; padding: 3px; border: 1px solid var(--qj-border-default); border-radius: 999px; }
.pm-mode-rail button { color: var(--qj-text-secondary); background: transparent; border: 1px solid transparent; border-radius: 999px; padding: 4px; cursor: pointer; font: inherit; }
.pm-mode-rail button[aria-pressed="true"] { color: var(--qj-text-primary); background: var(--qj-bg-surface); border-color: var(--qj-border-default); font-weight: 650; }
.pm-mode-rail button:disabled { cursor: default; opacity: .62; }
.pm-memory-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 12px; color: var(--qj-text-secondary); font-variant-numeric: tabular-nums; }
.pm-memory-grid b { color: var(--qj-text-primary); }
.pm-automation form { display: grid; gap: 8px; border-top: 1px solid var(--qj-border-default); padding-top: 8px; }
.pm-automation form label { display: grid; gap: 3px; }
.pm-automation :is(input, select) { box-sizing: border-box; width: 100%; border: 1px solid var(--qj-border-default); border-radius: 5px; padding: 5px 8px; color: var(--qj-text-primary); background: var(--qj-bg-surface); font: inherit; }
.pm-settings-memory { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: start; gap: 10px; width: 100%; }
.pm-settings-memory .pm-automation { width: min(100%, 465px); min-width: 0; max-width: none; max-height: none; border: 1px solid var(--qj-border-default); border-radius: 12px; }
`;

export const SETTINGS_STYLES = `
.pm-settings-views { display: flex; gap: 5px; padding-block-end: 6px; border-bottom: 1px solid var(--qj-border-default); width: 100%; }
.pm-settings-views button[aria-pressed="true"] { color: var(--qj-text-primary); font-weight: 650; border-color: var(--qj-text-secondary); }
.pm-settings-library { width: 100%; min-width: 0; }
.pm-settings-library .pm-root { height: auto; overflow: visible; padding: 12px 0; }
`;

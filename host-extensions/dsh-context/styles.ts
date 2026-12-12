export const CSS = `
.dsh-explorer {
  box-sizing: border-box;
  container: insight / inline-size;
  min-width:0; min-height:0; width:100%;
  height: 100%;
  overflow: auto;
  padding: 14px;
  color: var(--qj-text-primary);
  font: 13px/1.45 var(--qj-font-sans);
  overflow-wrap: anywhere;
}
.dsh-explorer h1, .dsh-explorer h2, .dsh-explorer h3, .dsh-explorer p,
.dsh-explorer dl, .dsh-explorer dd, .dsh-explorer ol, .dsh-explorer ul { margin: 0; }
.dsh-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; }
.dsh-masthead { margin-bottom: 12px; }
.dsh-masthead h1 { display: flex; align-items: center; gap: 8px; font-size: 16px; }
.dsh-masthead h1 svg { color: var(--qj-brand-primary); }
.dsh-explorer h2, .dsh-explorer h3 { font-size:13px; font-weight:600; line-height:1.45; }
.dsh-explorer :is(section,dl,fieldset,button) { min-width:0; box-sizing:border-box; }
.dsh-explorer h2 { font-size:14px; }
.dsh-heading h3 { font-size: 13px; }
.dsh-muted { color: var(--qj-text-secondary); font-size: 12px; }
.dsh-failed { color: var(--qj-status-danger); }
.dsh-section { display:grid; grid-template-columns:minmax(0,1fr); align-content:start; gap:8px; padding: 12px 0; border-top: 1px solid var(--qj-border-default); }
.dsh-relations { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.dsh-button {
  display: inline-flex;
  width: fit-content;
  max-width: 100%;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  border-radius: var(--qj-radius-sm);
  border: 1px solid var(--qj-border-default);
  background: var(--qj-bg-surface);
  color: var(--qj-text-primary);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.dsh-button svg { flex: none; }
.dsh-button:disabled { cursor: default; opacity: 0.7; }
.dsh-button:hover:not(:disabled), .dsh-recent-row:hover { background: var(--qj-bg-hover); }
.dsh-explorer :is(button, summary):focus-visible { outline: 2px solid var(--qj-brand-primary); outline-offset: -2px; }
.dsh-window {
  display: grid;
  gap: 7px;
  padding: 11px 12px;
  border-radius: var(--qj-radius-md);
  background: var(--qj-bg-subtle);
  font-variant-numeric: tabular-nums;
}
.dsh-window-size strong { font-size:21px; }
.dsh-window summary { cursor:pointer; }
.dsh-allocation { display: flex; gap: 2px; height: 8px; overflow: hidden; border-radius: var(--qj-radius-sm); }
.dsh-allocation span, .dsh-swatch { background: var(--part); }
.dsh-allocation span { flex-basis: 0; }
.dsh-swatch { width: 7px; height: 7px; border-radius: 50%; flex: none; }
.dsh-explorer [data-part="user"] { --part: var(--qj-brand-primary); }
.dsh-explorer [data-part="assistant"] { --part: var(--qj-text-secondary); }
.dsh-explorer [data-part="tool-result"] { --part:var(--qj-status-success); }
.dsh-explorer [data-part="tools"] { --part:color-mix(in srgb,var(--qj-brand-primary) 60%,var(--qj-status-danger)); }
.dsh-composition > div { display: flex; justify-content: space-between; gap: 8px; }
.dsh-composition dt { display: flex; align-items: center; gap: 6px; }
.dsh-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 115px), 1fr)); gap: 6px 10px; }
.dsh-stats dt { color: var(--qj-text-secondary); font-size: 12px; }
.dsh-stats dd { font-weight: 600; font-variant-numeric: tabular-nums; }
.dsh-tools { display: flex; flex-wrap: wrap; gap: 4px; list-style: none; padding: 0; }
.dsh-tools li { padding: 3px 6px; background: var(--qj-bg-subtle); border-radius: var(--qj-radius-sm); }
.dsh-events summary { cursor: pointer; width: fit-content; padding: 3px 0; }
.dsh-timeline { list-style: none; padding: 0 0 0 8px; border-left: 2px solid var(--qj-border-default); }
.dsh-timeline li { display: grid; gap: 1px; padding: 4px 6px; }
.dsh-timeline li + li { border-top: 1px solid var(--qj-border-subtle); }
.dsh-timeline li[aria-current=true] { background:var(--qj-brand-soft); border-inline-start:2px solid var(--qj-brand-primary); }
.dsh-tick { display: flex; flex-wrap: wrap; gap: 3px 8px; font-variant-numeric: tabular-nums; }
.dsh-recent { list-style: none; padding: 0; }
.dsh-recent li + li { border-top: 1px solid var(--qj-border-subtle); }
.dsh-recent-row {
  display: grid;
  gap: 2px;
  width: 100%;
  padding: 8px;
  border: 0;
  border-radius: var(--qj-radius-sm);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  font-variant-numeric: tabular-nums;
}
.dsh-recent-row[aria-pressed="true"] { background: var(--qj-bg-active); }
.dsh-row-title { font-weight: 600; }
.dsh-row-links { display: flex; flex-wrap: wrap; gap: 2px 8px; }
.dsh-explorer [data-part="system"] { --part: var(--qj-status-warning); }

.dsh-explorer [data-part="injected"] { --part: var(--qj-status-danger); }
.dsh-dialog { max-height: min(68vh, 670px); pointer-events: auto; overscroll-behavior: contain; padding: 0 2px; }
.dsh-dashboard { max-width:1300px; margin-inline:auto; padding:26px 20px 18px; }
.dsh-dashboard .dsh-masthead { justify-content:start; gap:8px; }
.dsh-dashboard .dsh-masthead h1 { font-size:20px; font-weight:500; line-height:28px; margin-right:8px; }
.dsh-dashboard .dsh-masthead > .dsh-filters { margin-inline-start:auto; }
.dsh-masthead > .dsh-button { border-radius:99px; padding:4px 11px; color:var(--qj-text-secondary); background:var(--qj-bg-subtle); }
.dsh-range { display:flex; align-items:center; border-radius:var(--qj-radius-sm); padding:2px; background:var(--qj-bg-subtle); }
.dsh-range .dsh-button { background:none; border-color:transparent; padding:3px 8px; }
.dsh-range .dsh-button[aria-pressed=true] { background:var(--qj-bg-surface); border-color:var(--qj-border-default); color:var(--qj-text-primary); }
.dsh-overview { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; margin-bottom:14px; }
.dsh-overview > .dsh-section, .dsh-card, .dsh-session > .dsh-window { border:1px solid var(--qj-border-default); border-radius:var(--qj-radius-md); padding:12px; gap:10px; background:var(--qj-bg-surface); }
.dsh-overview > .dsh-section > :first-child, .dsh-card > :first-child, .dsh-session > .dsh-window > :first-child { border-bottom:1px solid var(--qj-border-subtle); padding-bottom:7px; }
.dsh-kpis { grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; }
.dsh-kpis > div { padding:7px; text-align:center; background:var(--qj-bg-subtle); border-radius:var(--qj-radius-sm); }
.dsh-kpis dt { font-weight:500; font-size:11px; }
.dsh-kpis dd { margin-top:3px; font-size:14px; }
.dsh-kpis i { display:inline-block; margin-right:5px; }
.dsh-heading label { font-size:12px; }
.dsh-directory { border-top:none; padding:0; }
.dsh-directory .dsh-heading { margin-bottom:2px; }
.dsh-donut { display:block; position:absolute; top:14px; right:12px; width:38px; height:38px; border-radius:50%; background:conic-gradient(var(--qj-status-warning) 0 var(--input), var(--qj-status-success) var(--input) var(--prompt), var(--qj-brand-primary) var(--prompt)); mask-image:radial-gradient(transparent 49%,black 51%); }
.dsh-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.dsh-filters label, .dsh-heading label { display: inline-flex; align-items: center; gap: 4px; }
.dsh-explorer :is(select, input) { min-width: 0; max-width: 100%; padding: 4px 6px; border: 1px solid var(--qj-border-default); border-radius: var(--qj-radius-sm); color: inherit; background: var(--qj-bg-surface); font: inherit; }
.dsh-explorer :is(select, input):focus-visible { outline: 2px solid var(--qj-brand-primary); }
.dsh-button[aria-pressed="true"], .dsh-step[aria-pressed="true"] { background: var(--qj-bg-active); border-color: var(--qj-brand-primary); }
.dsh-coverage { padding:0 0 12px; }
.dsh-week { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:2px; height:115px; background:repeating-linear-gradient(to top,transparent 0px,transparent 29px,var(--qj-border-subtle) 29px,var(--qj-border-subtle) 30px); background-position-y:12px; }
.dsh-week button { display:grid; padding:0; gap:6px; grid-template-rows:minmax(0,1fr) auto; align-items:end; justify-items:center; border:0; background:transparent; border-radius:5px; font:10px/1.2 var(--qj-font-sans); color:var(--qj-text-secondary); cursor:pointer; }
.dsh-week button:hover, .dsh-week button[aria-pressed=true] { background:var(--qj-bg-hover); }
.dsh-week button[aria-pressed=true] { color:var(--qj-brand-primary); font-weight:600; }
.dsh-week-bars { display:flex; gap:3px; height:calc(100% - 14px); align-items:end; position:relative; }
.dsh-week-bars small { position:absolute; left:50%; transform:translateX(-50%); font:10px/1.3 var(--qj-font-sans); white-space:nowrap; }
.dsh-step-scroll .dsh-step { min-width:36px; }
.dsh-week-bars i, .dsh-legend i { width:10px; background:var(--qj-brand-primary); border-radius:3px 3px 0 0; }
.dsh-week-bars i + i, .dsh-legend i:last-of-type { background:var(--qj-status-success); }
.dsh-legend { display:flex; align-items:center; gap:5px; font-size:11px; color:var(--qj-text-secondary); }
.dsh-legend i { height:8px; border-radius:2px; }
.dsh-header-entries { display:flex; flex:none; min-width:0; overflow-x:auto; padding:0 14px; gap:16px; border-bottom:1px solid var(--qj-border-subtle); }
.dsh-header-entries button { flex:none; background:transparent; border:0; border-radius:0; color:var(--qj-text-secondary); padding:8px 2px; font:500 13px var(--qj-font-sans); cursor:pointer; }
.dsh-header-entries button[aria-selected=true] { color:var(--qj-text-primary); box-shadow:inset 0 -2px var(--qj-brand-primary); }
.dsh-header-entries button:hover { color:var(--qj-brand-primary); }
.dsh-header-entries button:focus-visible, .dsh-tab-panel:focus-visible { outline:2px solid var(--qj-brand-primary); outline-offset:-2px; }
.dsh-tab-panel { flex:1 1 100%; min-height:0; min-width:0; overflow:auto; overscroll-behavior:contain; }
.dsh-tab-panel > .dsh-explorer { max-width:1100px; margin:auto; }
.dsh-inline-fleet summary { cursor: pointer; }
.dsh-preferences { height: auto; padding: 0; }
.dsh-preferences fieldset { display: grid; gap: 8px; min-width: 0; padding: 10px; border: 1px solid var(--qj-border-default); border-radius: var(--qj-radius-md); }
.dsh-preferences fieldset label { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
.dsh-heat { display:grid; grid-template-columns:repeat(14,minmax(0,1fr)); gap:4px; }
.dsh-heat-day { border:0; padding:0; border-radius:4px; background:color-mix(in srgb,var(--qj-brand-primary) var(--intensity),var(--qj-bg-subtle)); height:20px; cursor:pointer; }
.dsh-heat-day:hover,.dsh-heat-day[aria-pressed=true] { outline:2px solid var(--qj-text-primary); outline-offset:1px; }
.dsh-session-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,265px),1fr)); gap:10px; }
.dsh-session-grid .dsh-recent-row { position:relative; padding:12px; border:1px solid var(--qj-border-default); gap:5px; border-radius:var(--qj-radius-md); }
.dsh-session-grid .dsh-recent-row:hover { border-color:var(--qj-brand-primary); }
.dsh-session-grid .dsh-recent-row:has(.dsh-donut) > :is(strong,span:first-of-type) { padding-right:48px; }
.dsh-session-grid .dsh-recent-row strong { text-overflow:ellipsis; white-space:nowrap; overflow:hidden; }
.dsh-session-grid .dsh-recent-row span { font-size:12px; }
.dsh-step-scroll { display:flex; gap:3px; overflow:auto; padding:4px 0; }
.dsh-step { display:grid; justify-items:center; gap:3px; min-width:36px; padding:3px; border:1px solid transparent; border-radius:var(--qj-radius-sm); background:transparent; color:inherit; font:inherit; font-size:11px; cursor:pointer; }
.dsh-step:hover { background:var(--qj-bg-hover); }
.dsh-track { position:relative; display:block; width:12px; height:50px; }
.dsh-stick { width:100%; display:flex; flex-direction:column-reverse; position:absolute; bottom:0; background:var(--qj-brand-primary); border-radius:2px; overflow:hidden; }
.dsh-stick i { background:var(--part); }
.dsh-track[data-split=true] .dsh-stick { bottom:50%; }
.dsh-track[data-split=true] .dsh-stick[data-negative=true] { top:50%; bottom:auto; background:var(--qj-status-warning); }
.dsh-session { gap:10px; }
.dsh-session > .dsh-heading { grid-column:1/-1; }
.dsh-fleet-stats { display:flex; flex-wrap:wrap; gap:8px 20px; padding:8px 12px; border-radius:var(--qj-radius-sm); background:var(--qj-bg-subtle); margin-bottom:12px; }
.dsh-agent { border:1px solid var(--qj-border-subtle); padding:10px; }
.dsh-agent[aria-pressed=true] { border-color:var(--qj-brand-primary); background:var(--qj-brand-soft); }
@container insight (min-width:760px) {
  .dsh-session { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .dsh-session > .dsh-relations, .dsh-session > p { grid-column:1/-1; }
  .dsh-session > .dsh-browser { grid-column:2; grid-row:span 2; }
  .dsh-session > .dsh-events-card { grid-column:1; align-self:start; }
}
@container insight (max-width:690px) {
  .dsh-overview { grid-template-columns:minmax(0,1fr); }
  .dsh-dashboard .dsh-masthead > .dsh-filters { margin-inline-start:0; }
}
@container insight (max-width:340px) {
  .dsh-kpis { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .dsh-heat { grid-template-columns:repeat(8,minmax(0,1fr)); }
  .dsh-week button { font-size:9px; }
}
.dsh-items { max-height: 250px; overflow: auto; list-style: none; padding: 0; }
.dsh-items li { border-top: 1px solid var(--qj-border-subtle); padding: 4px 0; }
.dsh-items summary { cursor: pointer; }
.dsh-items p { padding-inline-start: 14px; }
`;

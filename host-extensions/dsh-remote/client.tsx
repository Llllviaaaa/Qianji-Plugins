import type { Context } from "@deepseek-ai/cordis";
import { Globe } from "lucide-react";
import { registerReviews } from "./review-client.tsx";
import { STYLES } from "./styles.ts";
import { createEntryFlow, registerSidebarEntry, SETTINGS_PAGE, WORKBENCH_TAB } from "./entry-flow.ts";
import { RemotePicker, RemoteSettings } from "./entry-ui.tsx";
import { WorkspaceEntry } from "./workspace-panel.tsx";

export const name = "dsh-remote-client";
export const inject = ["slots", "styles", "menuService"];

export function apply(ctx: Context, config: { workspaces?: string } = {}): void {
  registerReviews(ctx, "dsh-remote");
  const flow = createEntryFlow();
  ctx.styles.inject(STYLES, "remote-workspace");
  ctx.menuService.register({
    id: "dsh-remote-add-workspace", location: "menubar.file", label: "添加远程工作区…", onSelect: flow.show,
  });
  ctx.slots.register("shell.modals", { id: "dsh-remote-picker", component: () => <RemotePicker flow={flow} /> });
  registerSidebarEntry(ctx.slots, (slot) => {
    ctx.slots.register(slot, {
      id: "dsh-remote-add-workspace", order: 70,
      component: () => <button type="button" className="nav-item pid-sidebar-plugin-nav-btn" title="添加远程工作区" onClick={flow.show}>
        <Globe size={15} strokeWidth={1.75} aria-hidden /><span className="pid-sidebar-plugin-nav-label">远程工作区</span>
      </button>,
    });
  });
  const meta = { label: "远程工作区", icon: <Globe size={15} aria-hidden /> };
  ctx.slots.register("settings.pages", {
    id: SETTINGS_PAGE, key: "plugin:" + SETTINGS_PAGE, meta,
    component: ({ closeSettings }) => <RemoteSettings defaults={config} onOpenPicker={() => { closeSettings(); flow.show(); }} />,
  });
  ctx.slots.register("workbench.panes", {
    id: WORKBENCH_TAB, key: WORKBENCH_TAB, meta,
    component: () => <WorkspaceEntry flow={flow} />,
  });
}

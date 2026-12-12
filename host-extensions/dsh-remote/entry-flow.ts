import { RPC, type DirectoryView, type OpenWorkspace, type ProfileSummary } from "./protocol.ts";

export const SETTINGS_PAGE = "dsh-remote-settings";
export const WORKBENCH_TAB = "dsh-remote-panel";
export const PLUGIN_ID = "dsh-remote";
export const SIDEBAR_NAV = "sidebar.nav";

// The list directly above the workspace selector. Never replace the built-in header.
export function registerSidebarEntry(slots: {
  inspectSlot(slot: string): { slotKey: string; kind: string; scope: string };
}, add: (slot: typeof SIDEBAR_NAV) => void): boolean {
  try {
    const info = slots.inspectSlot(SIDEBAR_NAV);
    if (info.slotKey !== SIDEBAR_NAV || info.kind !== "list" || info.scope !== "root") return false;
    add(SIDEBAR_NAV);
    return true;
  } catch { return false; } // File menu and Settings remain available.
}

type Request = <T>(method: string, params: Record<string, unknown>) => Promise<T>;

/** Renderer-only navigation. No capabilities, workspaces or RPCs are created here. */
export function createEntryFlow() {
  let snapshot: { picker: boolean; profileId: string; generation: number } = { picker: false, profileId: "", generation: 0 };
  const listeners = new Set<() => void>();
  function update(value: typeof snapshot) {
    snapshot = value;
    for (const notify of listeners) notify();
  }
  return {
    snapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    show: () => update({ ...snapshot, picker: true }),
    hide: () => update({ ...snapshot, picker: false }),
    choose(profileId: string, profiles: readonly ProfileSummary[]) {
      if (!snapshot.picker || !profiles.some((profile) => profile.id === profileId)) return false;
      update({ picker: false, profileId, generation: snapshot.generation + 1 });
      return true;
    },
  };
}

/** A failed exact match is not permission to switch to a different target. */
export function findTarget(profiles: readonly ProfileSummary[], selection: string): ProfileSummary | undefined {
  return selection ? profiles.find((profile) => profile.id === selection) : profiles[0];
}

export async function approveAndLoad(options: {
  request: Request;
  profileId: string;
  requestId: string;
  live: () => boolean;
  release: (access: string) => void;
  onOpen: (workspace: OpenWorkspace) => void;
  onDirectory: (directory: DirectoryView) => void;
}): Promise<void> {
  const { request, profileId, requestId, live, release, onOpen, onDirectory } = options;
  if (!live()) return;
  const opened = await request<OpenWorkspace>(RPC.open, { profileId, requestId });
  if (!live()) { release(opened.access); return; }
  onOpen(opened);
  const directory = await request<DirectoryView>(RPC.list, { access: opened.access, trail: [] });
  if (live()) onDirectory(directory);
}

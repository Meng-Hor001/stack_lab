import { desktop } from "../inventory";
import { previewStore, type Action, type Snapshot } from "../workspaces";

const preview = previewStore();
export async function workspace(action: Action): Promise<Snapshot> {
  return desktop ? window.__TAURI__!.core.invoke<Snapshot>("workspace", { action }) : preview(action);
}

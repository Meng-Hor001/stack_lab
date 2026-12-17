import { desktop, workspace as save } from "../inventory";
import { previewStore } from "../demo/workspaces";
import type { Action, Snapshot } from "../domain/workspaces";

const preview = desktop ? undefined : previewStore();
export async function workspace(action: Action): Promise<Snapshot> {
  return preview ? preview(action) : save(action);
}

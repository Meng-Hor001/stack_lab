import { commandError } from "../ipc/errors";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Action, Snapshot } from "../domain/workspaces";

import { demo, desktop, localHttps } from "../inventory";
import { workspace } from "../ipc/workspaces";
function useStore() {
  const [data, update] = useState<Snapshot>();
  const [error, fail] = useState("");
  const [pending, wait] = useState(true);
  const locked = useRef(false);
  const beforeLeave = useRef<(() => Promise<boolean>) | null>(null);
  async function run(action: Action) {
    if (locked.current) return false;
    locked.current = true;
    wait(true);
    fail("");
    try {
      if (["create","select","delete"].includes(action.kind) && beforeLeave.current &&
          !await beforeLeave.current()) return false;
      if (desktop && !demo && ["create","select","delete"].includes(action.kind)) await localHttps("stop");
      update(await workspace(action));
      return true;
    } catch (e) {
      fail(commandError(e).message);
      return false;
    } finally {
      locked.current = false;
      wait(false);
    }
  }
  useEffect(() => { void run({ kind: "list" }); }, []);
  const current = data?.items.find(w => w.id === data.active);
  return { data, current, pending, run, error, beforeLeave, clear: () => fail("") };
}
export const WorkspaceContext = createContext<ReturnType<typeof useStore> | null>(null);
export function Workspaces({ children }: { children: ReactNode }) {
  return <WorkspaceContext.Provider value={useStore()}>{children}</WorkspaceContext.Provider>;
}
export const useWorkspaces = () => useContext(WorkspaceContext)!;

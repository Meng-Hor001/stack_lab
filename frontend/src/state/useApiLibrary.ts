import { useEffect, useRef, useState } from "react";
import { apiLibrary, demo, desktop } from "../inventory";
import { demoLibrary } from "../demo/requests";
import { commandError } from "../ipc/errors";
import { emptyLibrary, serialize, validate, type Library, type Named, type Template } from "../domain/apiLibrary";

export type LibraryAction =
  | {kind:"collection"|"folder"|"environment"; item?:Named; parent?:string; importFile?:boolean}
  | {kind:"request"; item?:Named; template:Template; group:string; saved?:(id:string)=>void}
  | {kind:"import"};
const preview = new Map<string,string>();

const sample = (id:string) => preview.get(id) ?? (demo && id === "development" ? JSON.stringify(demoLibrary()) : undefined);
/** Saved requests of a project, read without opening the API client. */
export async function savedRequests(id:string) {
  const data = desktop ? (await apiLibrary(id,0,null))[1] : sample(id);
  return data ? validate(JSON.parse(data)).requests : [];
}
/** How many requests another project holds, or undefined when it cannot be read. */
export async function countRequests(id:string) {
  try {
    return (await savedRequests(id)).length;
  } catch { return undefined; }
}

export function useApiLibrary(workspace?:string) {
  const [lib,set] = useState(emptyLibrary);
  const [action,open] = useState<LibraryAction>();
  const [error,fail] = useState("");
  const [ready,loaded] = useState(false);
  const [busy,wait] = useState(false);
  const revision = useRef(0);
  const lock = useRef(false);
  useEffect(() => {
    if (!workspace) return;
    let live = true;
    async function load(id:string) {
      try {
        const [rev,data] = desktop ? await apiLibrary(id,0,null) : [0,sample(id)] as const;
        if (!live) return;
        revision.current = rev;
        set(data ? validate(JSON.parse(data)) : emptyLibrary());
        loaded(true);
      } catch (e) { if (live) fail(commandError(e).message); }
    }
    void load(workspace);
    return () => { live = false; };
  }, [workspace]);
  async function save(next:Library) {
    if (!workspace || !ready || lock.current) return false;
    lock.current = true;
    wait(true);
    fail("");
    try {
      const document = serialize(next);
      if (desktop) revision.current = (await apiLibrary(workspace,revision.current,document))[0];
      else preview.set(workspace,document);
      set(next);
      return true;
    } catch (e) {
      fail(commandError(e).message);
      return false;
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  function edit(a?:LibraryAction) { fail(""); open(a); }
  return {workspace,lib,action,edit,save,fail,error,busy,ready,env:lib.environments.find(e => e.id === lib.active)};
}
export type ApiStore = ReturnType<typeof useApiLibrary>;

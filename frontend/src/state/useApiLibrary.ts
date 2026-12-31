import { useEffect, useRef, useState } from "react";
import { apiLibrary, demo, desktop } from "../inventory";
import { demoLibrary } from "../demo/requests";
import { commandError } from "../ipc/errors";
import { emptyLibrary, serialize, templateOf, validate, type Library, type Named, type Saved, type Template } from "../domain/apiLibrary";

export type LibraryAction =
  | {kind:"collection"|"folder"|"environment"; item?:Named; parent?:string; importFile?:boolean}
  | {kind:"request"; item?:Named; template:Template; group:string; saved?:(id:string)=>void}
  | {kind:"import"};
const preview = new Map<string,string>();
/** Writes run one after another, also when the client closes and opens again. */
let queue:Promise<unknown> = Promise.resolve();
function inTurn<T>(run:()=>Promise<T>) {
  const result = queue.then(run);
  queue = result.catch(() => {});
  return result;
}
const replaced = new WeakMap<Saved,Saved>();
function newest(request:Saved) {
  for (let next = replaced.get(request); next; next = replaced.get(request)) request = next;
  return request;
}

const sample = (id:string) => preview.get(id) ?? (demo && id === "development" ? JSON.stringify(demoLibrary()) : undefined);
/** Saved requests of a project, read without opening TestLab. */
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
  /** The library as last written, which can be newer than the one on screen. */
  const written = useRef(lib);
  useEffect(() => {
    if (!workspace) return;
    let live = true;
    async function load(id:string) {
      try {
        await queue;
        const [rev,data] = desktop ? await apiLibrary(id,0,null) : [0,sample(id)] as const;
        if (!live) return;
        revision.current = rev;
        written.current = data ? validate(JSON.parse(data)) : emptyLibrary();
        set(written.current);
        loaded(true);
      } catch (e) { if (live) fail(commandError(e).message); }
    }
    void load(workspace);
    return () => { live = false; };
  }, [workspace]);
  async function write(next:Library) {
    if (!workspace) return;
    const document = serialize(next);
    if (desktop) revision.current = (await apiLibrary(workspace,revision.current,document))[0];
    else preview.set(workspace,document);
    written.current = next;
    set(next);
  }
  async function save(next:Library) {
    if (!workspace || !ready || lock.current) return false;
    lock.current = true;
    wait(true);
    fail("");
    try {
      // An automatic save may have finished after `next` was made. Keep its request.
      await inTurn(() => write({...next,requests:next.requests.map(newest)}));
      return true;
    } catch (e) {
      fail(commandError(e).message);
      return false;
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  /** Saves the fields of one request without interrupting anything. Returns why it could not, or nothing. */
  async function keep(id:string, template:Template) {
    if (!workspace || !ready) return "The library is not ready.";
    try {
      await inTurn(async () => {
        const old = written.current.requests.find(r => r.id === id);
        if (!old || JSON.stringify(templateOf(old)) === JSON.stringify(template)) return;
        const next = {...template,id,name:old.name,group:old.group};
        await write({...written.current,requests:written.current.requests.map(r => r === old ? next : r)});
        replaced.set(old,next);
      });
      return "";
    } catch (e) { return commandError(e).message; }
  }
  function edit(a?:LibraryAction) { fail(""); open(a); }
  return {workspace,lib,action,edit,save,keep,fail,error,busy,ready,env:lib.environments.find(e => e.id === lib.active)};
}
export type ApiStore = ReturnType<typeof useApiLibrary>;

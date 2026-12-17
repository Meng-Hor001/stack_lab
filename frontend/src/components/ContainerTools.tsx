import { useEffect, useRef, useState } from "react";
import { desktop, runtimeClient, type Container } from "../inventory";
import { commandError } from "../ipc/errors";

export function ContainerTools({ row, busy }: {row: Container; busy: boolean}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [path, setPath] = useState("");
  const [preview, setPreview] = useState(false);
  const [pending, wait] = useState(false);
  const [error, fail] = useState("");
  const [query, search] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<ReturnType<typeof runtimeClient>["containerTool"]>>>({});
  const revision = useRef(0);
  const disabled = busy || !desktop || !row.runtime || row.state !== "running";
  useEffect(() => () => { revision.current++; }, []);
  async function run(operation: "terminal"|"list"|"preview", target = "/") {
    if (disabled || !row.runtime) return;
    const token = ++revision.current;
    wait(true);
    fail("");
    if (operation !== "terminal") {
      if (!dialog.current?.open) dialog.current?.showModal();
      setPath(target);
      setPreview(operation === "preview");
      search("");
      setResult({});
    }
    try {
      const data = await runtimeClient(row.runtime.engine).containerTool(row.id,row.runtime.server,operation,target);
      if (revision.current === token) setResult(data);
    } catch (e) {
      if (revision.current === token) fail(commandError(e).message);
    } finally {
      if (revision.current === token) wait(false);
    }
  }
  const entries = result.entries?.filter(e => e.name.toLowerCase().includes(query.toLowerCase()))
    .sort((a,b) => Number(b.kind==="directory") - Number(a.kind==="directory") || a.name.localeCompare(b.name));
  return <>
    <div className="my-3 flex gap-2">
      <button className="flex-1" disabled={disabled || pending} onClick={() => run("terminal")}><img src="/icons/ssh.svg" alt=""/>Terminal</button>
      <button className="flex-1" disabled={disabled || pending} onClick={() => run("list")}>Files</button>
    </div>
    {disabled && !busy && <small>{desktop ? "Start the container to open files or a terminal." : "Terminal and files require a live desktop runtime."}</small>}
    {!path && error && <p role="alert" className="text-danger">{error}</p>}
    <dialog ref={dialog} aria-label="Container files" onClose={() => { revision.current++; wait(false); setPath(""); setResult({}); fail(""); }}
      className="m-auto w-[800px] max-w-[94vw] rounded-2xl border border-edge bg-panel p-6 text-ink shadow-xl backdrop:bg-black/60">
      <div className="flex items-center gap-3">
        <h2 className="truncate">Files · {row.name}</h2><small className="text-soft">Read only</small>
        <button className="ml-auto" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <div className="my-4 flex items-center gap-3">
        <button disabled={path === "/" || disabled} onClick={() => run("list", path.slice(0,path.lastIndexOf("/")) || "/")}>↑ Up</button>
        <code className="flex-1 truncate" title={path}>{path}</code>
        {!preview && <input type="search" aria-label="Filter files" placeholder="Filter files" value={query} onChange={e => search(e.target.value)}/>}
        <button disabled={pending || disabled} onClick={() => run(preview ? "preview" : "list",path)}>Reload</button>
      </div>
      <div className="h-[52vh] overflow-auto rounded-xl border border-line bg-field p-3">
        {pending && <p role="status">Loading…</p>}
        {error && <p className="text-danger" role="alert">{error}</p>}
        {entries?.length === 0 && <p>{query ? "No matching entries" : "Empty directory"}</p>}
        {entries?.map(e => <button className="plain h-10 w-full justify-between!" key={e.name}
          disabled={disabled || !["directory","file"].includes(e.kind)}
          onClick={() => run(e.kind==="directory" ? "list" : "preview",(path==="/"?"":path)+"/"+e.name)}>
          <b className={"truncate " + (e.kind==="directory" ? "text-mint":"")}>{e.name}</b><small>{e.kind}</small>
        </button>)}
        {result.truncated && <p>Showing the first 64 KiB.</p>}
        {result.text != null && <pre className="whitespace-pre-wrap wrap-anywhere">{result.text || "Empty file"}</pre>}
      </div>
    </dialog>
  </>;
}

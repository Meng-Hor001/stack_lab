import { useEffect, useRef, useState } from "react";
import { desktop, runtimeClient, type Container } from "../inventory";
import { commandError } from "../ipc/errors";
import { Icon } from "./Icon";
import { bytes } from "../domain/monitoring";
import { useTransfer } from "../state/useTransfer";

/** Files of a running container. The desktop asks for the place on this computer before it copies anything. */
export function ContainerFiles({ row, busy }: {row: Container; busy: boolean}) {
  const [path, setPath] = useState("");
  const [preview, setPreview] = useState(false);
  const [pending, wait] = useState(false);
  const [error, fail] = useState("");
  const [query, search] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<ReturnType<typeof runtimeClient>["containerTool"]>>>({});
  const revision = useRef(0);
  const copy = useTransfer();
  const disabled = busy || !desktop || !row.runtime || row.state !== "running";
  useEffect(() => () => { revision.current++; }, []);
  async function run(operation: "list"|"preview", target = "/") {
    if (disabled || !row.runtime) return;
    const token = ++revision.current;
    wait(true);
    fail("");
    setPath(target);
    setPreview(operation === "preview");
    search("");
    setResult({});
    try {
      const data = await runtimeClient(row.runtime.engine).containerTool(row.id,row.runtime.server,operation,target);
      if (revision.current === token) setResult(data);
    } catch (e) {
      if (revision.current === token) fail(commandError(e).message);
    } finally {
      if (revision.current === token) wait(false);
    }
  }
  const inside = (name: string) => (path === "/" ? "" : path) + "/" + name;
  async function transfer(kind: "save" | "add", target: string, folder: boolean) {
    const runtime = row.runtime;
    if (!runtime) return;
    const copied = await copy.run(runtime.engine, id => runtimeClient(runtime.engine).containerFiles(runtime.server, row.id, { kind, path: target, folder }, id));
    if (copied && kind === "add") void run("list", target);
  }
  const entries = result.entries?.filter(e => e.name.toLowerCase().includes(query.toLowerCase()))
    .sort((a,b) => Number(b.kind==="directory") - Number(a.kind==="directory") || a.name.localeCompare(b.name));
  useEffect(() => { if (!disabled) void run("list"); }, []);
  if (disabled) return <p className="inspector-note">{!desktop ? "Files require the desktop app." : "Start the container to browse its files."}</p>;
  return <div className="container-files">
    <div className="files-path">
      <button className="icon-btn" aria-label="Parent folder" title="Parent folder" disabled={path === "/" || pending}
        onClick={() => run("list", path.slice(0,path.lastIndexOf("/")) || "/")}><Icon name="chevronLeft" size={16}/></button>
      <code title={path}>{path || "/"}</code>
      <button className="icon-btn" aria-label="Reload files" title="Reload" disabled={pending} onClick={() => run(preview ? "preview" : "list",path || "/")}><Icon name="refresh" size={14}/></button>
    </div>
    <div className="files-actions">
      {preview ? <button className="btn small" disabled={copy.busy || pending} onClick={() => void transfer("save", path, false)}><Icon name="download" size={14}/>Save file</button> : <>
        <button className="btn small" disabled={copy.busy || pending} onClick={() => void transfer("add", path || "/", false)}><Icon name="plus" size={14}/>Add files</button>
        <button className="btn small" disabled={copy.busy || pending} onClick={() => void transfer("add", path || "/", true)}><Icon name="folderPlus" size={14}/>Add folder</button></>}
    </div>
    {copy.busy && <div className="files-copy" role="status"><Icon name="refresh" size={14} className="animate-spin"/>{copy.moved ? "Copying… " + bytes(copy.moved).join(" ").trim() : "Waiting for your choice…"}
      <button className="link" onClick={copy.cancel}>Cancel</button></div>}
    {copy.done && <div className="files-copy" role="status" data-tone="mint"><Icon name="check" size={14}/>{copy.done}.</div>}
    {copy.error && <p className="text-danger" role="alert">{copy.error}</p>}
    {!preview && <label className="search-field"><Icon name="search" size={16}/>
      <input type="search" aria-label="Filter files" placeholder="Filter files" value={query} onChange={e => search(e.target.value)}/></label>}
    {pending && <p role="status">Loading…</p>}
    {error && <p className="text-danger" role="alert">{error}</p>}
    {entries?.length === 0 && <p>{query ? "No matching entries" : "Empty directory"}</p>}
    {!!entries?.length && <div className="files-list">{entries.map(e => <div key={e.name}><button disabled={pending || !["directory","file"].includes(e.kind)}
      onClick={() => run(e.kind==="directory" ? "list" : "preview",inside(e.name))}>
      <Icon name={e.kind==="directory" ? "folder" : "logs"} size={14}/><span title={e.name}>{e.name}</span>{e.kind==="directory" && <Icon name="chevron" size={14}/>}
    </button>{["directory","file"].includes(e.kind) && <button className="icon-btn" aria-label={"Save " + e.name + " to this computer"} title="Save to this computer"
      disabled={copy.busy || pending} onClick={() => void transfer("save", inside(e.name), e.kind==="directory")}><Icon name="download" size={14}/></button>}</div>)}</div>}
    {result.text != null && <pre>{result.text || "Empty file"}</pre>}
    {result.truncated && <p>Showing the first 64 KiB.</p>}
  </div>;
}

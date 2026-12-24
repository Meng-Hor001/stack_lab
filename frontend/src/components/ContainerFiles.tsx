import { useEffect, useRef, useState } from "react";
import { desktop, runtimeClient, type Container } from "../inventory";
import { commandError } from "../ipc/errors";
import { Icon } from "./Icon";

/** Read-only view of a running container's files. */
export function ContainerFiles({ row, busy }: {row: Container; busy: boolean}) {
  const [path, setPath] = useState("");
  const [preview, setPreview] = useState(false);
  const [pending, wait] = useState(false);
  const [error, fail] = useState("");
  const [query, search] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<ReturnType<typeof runtimeClient>["containerTool"]>>>({});
  const revision = useRef(0);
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
    {!preview && <label className="search-field"><Icon name="search" size={16}/>
      <input type="search" aria-label="Filter files" placeholder="Filter files" value={query} onChange={e => search(e.target.value)}/></label>}
    {pending && <p role="status">Loading…</p>}
    {error && <p className="text-danger" role="alert">{error}</p>}
    {entries?.length === 0 && <p>{query ? "No matching entries" : "Empty directory"}</p>}
    {!!entries?.length && <div className="files-list">{entries.map(e => <button key={e.name} disabled={pending || !["directory","file"].includes(e.kind)}
      onClick={() => run(e.kind==="directory" ? "list" : "preview",(path==="/"?"":path)+"/"+e.name)}>
      <Icon name={e.kind==="directory" ? "folder" : "logs"} size={14}/><span title={e.name}>{e.name}</span>{e.kind==="directory" && <Icon name="chevron" size={14}/>}
    </button>)}</div>}
    {result.text != null && <pre>{result.text || "Empty file"}</pre>}
    {result.truncated && <p>Showing the first 64 KiB.</p>}
    <p>Read only</p>
  </div>;
}

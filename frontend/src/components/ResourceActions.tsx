import { useEffect, useRef, useState } from "react";
import { deletionBlock, type ResourcePage, type ResourceRow, type ResourceAction } from "../domain/resources";
import type { Runtime } from "../domain/runtimes";
import { desktop, runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import { Select } from "./Select";

type Service = ResourceRow["services"][number];
type Panel =
  | { type: "menu"; row: ResourceRow }
  | { type: "attach"; row: ResourceRow }
  | { type: "tag"; row: ResourceRow }
  | { type: "run"; row: ResourceRow }
  | { type: "create"; runtime: string }
  | { type: "logs"; title: string; lines: string[] };
const createLabels = { Images: "Pull image", Networks: "Create network", Volumes: "Create volume" };
const noun = { Images: "image", Networks: "network", Volumes: "volume" };

export function useResourceActions(page: ResourcePage, sources: Runtime[], busy: boolean,
  refresh: () => void, inspect: (row: ResourceRow) => void) {
  const [panel, open] = useState<Panel>();
  const [pending, progress] = useState("");
  const [feedback, report] = useState<{text: string; error?: boolean}>();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (panel) dialog.current?.showModal();
    else dialog.current?.close();
  }, [panel]);
  const disabled = !desktop || busy || !!pending;
  const createLabel = createLabels[page];
  function sourceOf(row: ResourceRow) {
    return sources.find(s => s.label === row.runtime && s.server === row.server);
  }
  async function execute(message: string, job: () => Promise<string>, mutate = true) {
    if (disabled) return;
    open(undefined);
    report(undefined);
    progress(message);
    try {
      const text = await job();
      if (text) report({text});
    } catch (error) {
      const failure = commandError(error);
      if (failure.code !== "cancelled") report({text:failure.message, error:true});
    } finally {
      progress("");
      if (mutate) refresh();
    }
  }
  function submit(source: Runtime, action: ResourceAction, title: string) {
    const description = {
      tag_image: ["Adding tag","Image tagged"],
      connect_network: ["Connecting container","Container connected"],
      disconnect_network: ["Disconnecting container","Container disconnected"],
      pull_image: ["Pulling image", "Image pulled"],
      run_image: ["Starting container", "Container started"],
      create_volume: ["Creating volume", "Volume created"],
      create_network: ["Creating network", "Network created"],
      delete_image: ["Deleting image", "Image deleted"],
      delete_network: ["Deleting network", "Network deleted"],
      delete_volume: ["Deleting volume", "Volume deleted"],
    }[action.kind];
    void execute(description[0] + " · " + title, async () => {
      await runtimeClient(source.engine).resourceAction(source.server, action);
      return description[1] + " · " + title + " · " + source.label;
    });
  }
  function buttons(row: ResourceRow) {
    const source = sourceOf(row);
    const reason = deletionBlock(row);
    return <>
      <div className="res-actions">
        {row.target?.kind === "delete_image" && <button disabled={disabled || !source}
          onClick={() => open({type:"run",row})}>Run container</button>}
        {row.target?.kind==="delete_image" && <button disabled={disabled || !source}
          onClick={()=>open({type:"tag",row})}>Add tag</button>}
        {row.candidates && <button disabled={disabled || !source || !row.candidates.length}
          title={row.candidates.length ? "Connect a running container" : "No unattached running containers on this runtime"}
          onClick={()=>open({type:"attach",row})}>Attach container</button>}
        <button className="res-delete" disabled={disabled || !source || !!reason} title={reason}
          onClick={() => {
            if (source && row.target && !reason) submit(source, row.target, row.title);
          }}>Delete {noun[page]}</button>
      </div>
      {reason && <p className="res-block">{reason}</p>}
    </>;
  }
  function controls(row: ResourceRow, service: Service) {
    const source = sourceOf(row);
    const running = service.state === "running";
    const client = source && runtimeClient(source.engine);
    function change(action: "start" | "stop" | "restart") {
      if (!source || !client) return;
      void execute("Updating " + service.name, async () => {
        await client.change(service, action);
        const snapshot = await client.inventory();
        const current = snapshot.rows.find(r => r.id === service.id);
        if (snapshot.server !== source.server || current?.state !== (action === "stop" ? "exited" : "running")) {
          throw Error("Container state could not be verified. Check Containers before retrying.");
        }
        return service.name + (action === "stop" ? " stopped." : action === "restart" ? " restarted." : " started.");
      });
    }
    return <div className="res-actions">
      <button disabled={disabled || !client || !["running","created","exited"].includes(service.state)}
        onClick={() => change(running ? "stop" : "start")}>{running ? "Stop" : "Start"}</button>
      {running && <button disabled={disabled || !client} onClick={() => change("restart")}>Restart</button>}
      {row.candidates && running && <button disabled={disabled || !source}
        onClick={()=>{
          const network=row.target;
          if (source && network?.kind==="delete_network") submit(source,{kind:"disconnect_network",
            name:network.name,id:network.id,container:service.id},service.name+" · "+network.name);
        }}>Detach</button>}
      <button disabled={disabled || !client} onClick={() => {
        if (client) void execute("Reading logs", async () => {
          const lines = await client.recentLogs(service.id);
          open({type:"logs",title:service.name + " · " + row.runtime, lines});
          return "";
        }, false);
      }}>View logs</button>
    </div>;
  }
  function copy(value: string) {
    open(undefined);
    navigator.clipboard?.writeText(value).then(() => report({text:"Copied to clipboard."}),
      () => report({text:"Copy failed.", error:true}));
    if (!navigator.clipboard) report({text:"Clipboard unavailable.",error:true});
  }
  const pull = page === "Images" && panel?.type === "create";
  return {
    pending, buttons, controls, createLabel,
    create: (runtime: string) => open({type:"create",runtime}),
    menu: (row: ResourceRow) => open({type:"menu",row}),
    feedback: (pending || feedback) && <div className="res-feedback" role={feedback?.error ? "alert" : "status"}>
      {pending || feedback?.text}
      {!pending && <button className="plain" aria-label="Dismiss" onClick={() => report(undefined)}>×</button>}
    </div>,
    dialog: <dialog ref={dialog} className="res-dialog" aria-label="Resource actions"
      onCancel={() => open(undefined)} data-logs={panel?.type === "logs"}>
      <button aria-label="Close" className="plain float-right" onClick={() => open(undefined)}>×</button>
      {panel?.type === "logs" && <>
        <h2>{panel.title}</h2>
        <pre>{panel.lines.join("\n") || "No log lines available."}</pre>
      </>}
      {panel?.type === "menu" && <>
        <h2>{panel.row.title}</h2>
        <p>{panel.row.runtime}</p>
        <div className="res-options">
          <button onClick={() => { inspect(panel.row); open(undefined); }}>Inspect {noun[page]}</button>
          {panel.row.cells[0] !== "<none>" && <button onClick={() => copy(panel.row.title)}>
            {page === "Images" ? "Copy image reference" : "Copy name"}</button>}
          {panel.row.target && "id" in panel.row.target && <button onClick={() => {
            const target = panel.row.target;
            if (target && "id" in target) copy(target.id);
          }}>Copy ID</button>}
        </div>
        {buttons(panel.row)}
      </>}
      {panel?.type==="attach" && <form onSubmit={e=>{
        e.preventDefault();
        const source=sourceOf(panel.row),network=panel.row.target;
        const id=new FormData(e.currentTarget).get("container");
        const service=panel.row.candidates?.find(c=>c.id===id);
        if (source && service && network?.kind==="delete_network")
          submit(source,{kind:"connect_network",name:network.name,id:network.id,container:service.id},service.name+" · "+network.name);
      }}>
        <h2>Attach container</h2>
        <p>{panel.row.title} · {panel.row.runtime}</p>
        <label>Running container
          <Select required name="container" aria-label="Running container">
            <option value="" disabled>Choose a container</option>
            {panel.row.candidates?.map(c=><option key={c.id} value={c.id}>{c.name} · {c.id.slice(0,12)}</option>)}
          </Select>
        </label>
        <button className="primary" disabled={disabled || !sourceOf(panel.row)}>Review connection</button>
      </form>}
      {panel?.type==="tag" && <form onSubmit={e=>{
        e.preventDefault();
        const source=sourceOf(panel.row);
        const reference=String(new FormData(e.currentTarget).get("reference")).trim();
        if (source && panel.row.target?.kind==="delete_image")
          submit(source,{kind:"tag_image",id:panel.row.target.id,reference},reference);
      }}>
        <h2>Add local tag</h2>
        <p>{panel.row.title} · {panel.row.runtime}</p>
        <label>Repository and tag
          <input name="reference" required maxLength={512} placeholder="team/orders:dev"/>
        </label>
        <button className="primary" disabled={disabled || !sourceOf(panel.row)}>Review tag</button>
      </form>}
      {(panel?.type === "create" || panel?.type === "run") && <form key={panel.type}
        onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const name = String(data.get("name")).trim();
          if (panel.type === "run") {
            const source = sourceOf(panel.row);
            if (source && panel.row.target?.kind === "delete_image")
              submit(source, {kind:"run_image",id:panel.row.target.id,name}, name);
          } else {
            const source = sources.find(s => s.engine === data.get("engine"));
            if (source) submit(source, pull ? {kind:"pull_image",reference:name} :
              {kind:page === "Networks" ? "create_network" : "create_volume",name}, name);
          }
        }}>
        <h2>{panel.type === "run" ? "Run container" : createLabel}</h2>
        {panel.type === "run" ? <p>{panel.row.title} · {panel.row.runtime}<br/>
          Uses the default command without publishing ports.</p> :
          <label>Runtime
            <Select required name="engine" aria-label="Target runtime"
              value={sources.find(s => s.label === panel.runtime)?.engine ?? (sources.length === 1 ? sources[0].engine : "")}
              onChange={e => open({type:"create",runtime:sources.find(s => s.engine === e.target.value)?.label ?? ""})}>
              <option value="" disabled>Choose runtime</option>
              {sources.map(s => <option key={s.engine} value={s.engine}>{s.label}</option>)}
            </Select>
          </label>}
        <label>{pull ? "Image reference" : panel.type === "run" ? "Container name" : page === "Networks" ? "Bridge network name" : "Local volume name"}
          <input name="name" required maxLength={pull ? 512 : 128} minLength={pull ? 1 : 2}
            pattern={pull ? undefined : "[a-zA-Z0-9][a-zA-Z0-9_.\\-]+"}
            placeholder={pull ? "docker.io/library/nginx:alpine" : "my-project"}/>
        </label>
        <button className="primary" disabled={disabled || (panel.type === "run" && !sourceOf(panel.row))}>
          {panel.type === "run" ? "Run container" : createLabel}
        </button>
      </form>}
    </dialog>,
  };
}

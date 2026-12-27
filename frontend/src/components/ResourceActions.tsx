import { useEffect, useRef, useState } from "react";
import { deletionBlock, type ResourcePage, type ResourceRow, type ResourceAction } from "../domain/resources";
import type { Runtime } from "../domain/runtimes";
import { demo, desktop, runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import { Icon } from "./Icon";
import { HubSearch, PushImage } from "./ImageTools";
import { LogLine } from "./LogLine";
import { Select } from "./Select";
import { Toast } from "./Toast";

type Service = ResourceRow["services"][number];
type Panel =
  | { type: "menu"; row: ResourceRow }
  | { type: "attach"; row: ResourceRow }
  | { type: "tag"; row: ResourceRow }
  | { type: "run"; row: ResourceRow }
  | { type: "create"; runtime: string }
  | { type: "logs"; title: string; lines: string[] };
const createLabels = { Images: "Download image", Networks: "Create network", Volumes: "Create volume" };
const noun = { Images: "image", Networks: "network", Volumes: "volume" };

export function useResourceActions(page: ResourcePage, sources: Runtime[], busy: boolean,
  refresh: () => void, inspect: (row: ResourceRow) => void, registries: () => void) {
  const [panel, open] = useState<Panel>();
  const [pending, progress] = useState("");
  const [feedback, report] = useState<{text: string; error?: boolean}>();
  const dialog = useRef<HTMLDialogElement>(null);
  const reference = useRef<HTMLInputElement>(null);
  const [pushing, push] = useState<ResourceRow>();
  useEffect(() => {
    if (panel) dialog.current?.showModal();
    else dialog.current?.close();
  }, [panel]);
  const disabled = !(desktop || demo) || busy || !!pending;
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
    void execute(description[0] + " " + title, async () => {
      await runtimeClient(source.engine).resourceAction(source.server, action);
      return description[1] + ". " + title + " on " + source.label;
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
        {desktop && row.target?.kind==="delete_image" && row.target.tag && <button disabled={disabled || !source}
          onClick={()=>{ open(undefined); push(row); }}>Push</button>}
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
        return "Container " + (action === "stop" ? "stopped. " : action === "restart" ? "restarted. " : "started. ") + service.name + " on " + source.label;
      });
    }
    return <div className="res-actions">
      <button disabled={disabled || !client} onClick={() => {
        if (client) void execute("Reading logs", async () => {
          const lines = await client.recentLogs(service.id);
          open({type:"logs",title:service.name, lines});
          return "";
        }, false);
      }} aria-label={"View logs of " + service.name}>Logs</button>
      {running && <button disabled={disabled || !client} onClick={() => change("restart")}>Restart</button>}
      <button disabled={disabled || !client || !["running","created","exited"].includes(service.state)}
        onClick={() => change(running ? "stop" : "start")}>{running ? "Stop" : "Start"}</button>
    </div>;
  }
  function detach(row: ResourceRow, service: Service) {
    const source = sourceOf(row), network = row.target;
    return <button className="link" disabled={disabled || !source} onClick={() => {
      if (source && network?.kind === "delete_network") submit(source, {kind:"disconnect_network",
        name:network.name,id:network.id,container:service.id}, service.name + " from " + network.name);
    }}>Detach</button>;
  }
  function copy(value: string) {
    open(undefined);
    navigator.clipboard?.writeText(value).then(() => report({text:"Copied to clipboard"}),
      () => report({text:"Copy failed.", error:true}));
    if (!navigator.clipboard) report({text:"Clipboard unavailable.",error:true});
  }
  const footer = (name: string, blocked: boolean) => <div className="sheet-actions">
    <button type="button" className="btn" onClick={() => open(undefined)}>Cancel</button>
    <button className="btn primary" disabled={disabled || blocked}>{name}</button></div>;
  const pull = page === "Images" && panel?.type === "create";
  return {
    deleteSelected: (rows: ResourceRow[], clear: () => void) => execute("Deleting selected " + page.toLowerCase(), async () => {
      const batches = new Map<Runtime, ResourceRow[]>();
      for (const row of rows) {
        const source = sourceOf(row);
        if (!source || deletionBlock(row)) throw Error("Refresh before deleting.");
        if (!batches.has(source)) batches.set(source, []);
        batches.get(source)!.push(row);
      }
      let deleted = 0;
      for (const [source, batch] of batches) {
        const client = runtimeClient(source.engine);
        const targets = batch.map(row => row.target!);
        if (demo) {
          if (!window.confirm("Delete from " + source.label + "?\n" + batch.map(row => row.title).join("\n"))) break;
          for (const target of targets) await client.resourceAction(source.server, target);
        } else {
          try {
            await client.deleteResources(source.server, targets);
          } catch (error) {
            const failure = commandError(error);
            if (failure.code === "cancelled") break;
            const previous = deleted ? "Deleted " + deleted + " on previous runtimes. " : "";
            throw Error(previous + source.label + ". " + failure.message);
          }
        }
        deleted += batch.length;
      }
      if (deleted === rows.length) clear();
      return deleted ? "Deleted " + deleted + " of " + rows.length + " selected." : "";
    }),
    pending, buttons, controls, detach, createLabel,
    create: (runtime: string) => open({type:"create",runtime}),
    menu: (row: ResourceRow) => open({type:"menu",row}),
    feedback: pending ? <span className="refresh-pill" role="status"><Icon name="refresh" size={14}/>{pending}…</span> :
      feedback ? <Toast notice={{ title: feedback.text.split(". ")[0].replace(/\.$/, ""), detail: feedback.text.split(". ").slice(1).join(". "),
        tone: feedback.error ? "danger" : "mint" }} dismiss={() => report(undefined)}/> : null,
    dialog: <><PushImage row={pushing} source={pushing && sourceOf(pushing)} close={() => push(undefined)} registries={registries}/><dialog ref={dialog} className="sheet" data-wide={panel?.type === "logs"} aria-label="Resource actions"
      onCancel={() => open(undefined)}>
      {panel?.type === "logs" && <><div className="sheet-body">
        <h2>Recent logs</h2><p>{panel.title}</p>
        <pre className="sheet-logs" tabIndex={0}>{panel.lines.length ? panel.lines.map((line,i) => <LogLine key={i} line={line}/>) : "No recent logs"}</pre>
      </div><div className="sheet-actions"><button className="btn" onClick={() => open(undefined)}>Close</button></div></>}
      {panel?.type === "menu" && <><div className="sheet-body">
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
      </div><div className="sheet-actions"><button className="btn" onClick={() => open(undefined)}>Close</button></div></>}
      {panel?.type==="attach" && <form onSubmit={e=>{
        e.preventDefault();
        const source=sourceOf(panel.row),network=panel.row.target;
        const id=new FormData(e.currentTarget).get("container");
        const service=panel.row.candidates?.find(c=>c.id===id);
        if (source && service && network?.kind==="delete_network")
          submit(source,{kind:"connect_network",name:network.name,id:network.id,container:service.id},service.name+" and "+network.name);
      }}><div className="sheet-body">
        <h2>Attach container</h2>
        <p>Connects a running container to {panel.row.title} on {panel.row.runtime}</p>
        <div className="sheet-fields"><label className="field">Running container
          <Select required name="container" aria-label="Running container">
            <option value="" disabled>Choose a container</option>
            {panel.row.candidates?.map(c=><option key={c.id} value={c.id}>{c.name}, {c.id.slice(0,12)}</option>)}
          </Select>
        </label></div></div>
        {footer("Attach", !sourceOf(panel.row))}
      </form>}
      {panel?.type==="tag" && <form onSubmit={e=>{
        e.preventDefault();
        const source=sourceOf(panel.row);
        const reference=String(new FormData(e.currentTarget).get("reference")).trim();
        if (source && panel.row.target?.kind==="delete_image")
          submit(source,{kind:"tag_image",id:panel.row.target.id,reference},reference);
      }}><div className="sheet-body">
        <h2>Add local tag</h2>
        <p>{panel.row.title} on {panel.row.runtime}</p>
        <div className="sheet-fields"><label className="field">Repository and tag
          <input className="mono" name="reference" required maxLength={512} placeholder="team/orders:dev"/>
        </label></div></div>
        {footer("Add tag", !sourceOf(panel.row))}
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
        }}><div className="sheet-body">
        <h2>{panel.type === "run" ? "Run container" : createLabel}</h2>
        <p>{panel.type === "run" ? panel.row.title + " on " + panel.row.runtime + ". Uses the default command without publishing ports." :
          pull ? "Downloads the image from its registry to the selected runtime" : page === "Networks" ? "Creates a local bridge network on the selected runtime" : "Creates a local volume on the selected runtime"}</p>
        <div className="sheet-fields">{panel.type === "create" && <label className="field">Runtime
            <Select required name="engine" aria-label="Target runtime"
              value={sources.find(s => s.label === panel.runtime)?.engine ?? (sources.length === 1 ? sources[0].engine : "")}
              onChange={e => open({type:"create",runtime:sources.find(s => s.engine === e.target.value)?.label ?? ""})}>
              <option value="" disabled>Choose runtime</option>
              {sources.map(s => <option key={s.engine} value={s.engine}>{s.label}</option>)}
            </Select>
          </label>}
        {pull && desktop && <HubSearch choose={name => { if (reference.current) reference.current.value = name; }}/>}
        <label className="field">{pull ? "Image reference" : panel.type === "run" ? "Container name" : page === "Networks" ? "Bridge network name" : "Local volume name"}
          <input ref={reference} className="mono" name="name" required maxLength={pull ? 512 : 128} minLength={pull ? 1 : 2}
            pattern={pull ? undefined : "[a-zA-Z0-9][a-zA-Z0-9_.\\-]+"}
            placeholder={pull ? "docker.io/library/nginx:alpine" : "my-project"}/>
        </label></div></div>
        {footer(panel.type === "run" ? "Run container" : createLabel, panel.type === "run" && !sourceOf(panel.row))}
      </form>}
    </dialog></>,
  };
}

import { EventTimeline } from "./EventTimeline";
import type { Settings, HistoryEntry } from "../domain/containers";
import { ExtraFields, LimitFields, PortFields } from "./ContainerOptions";
import { Facts } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { Select } from "./Select";
import { nameFor } from "../domain/dockerRun";
import { isRemote, type Runtime } from "../domain/runtimes";
import { Destination } from "./Destination";
import { useState, type FormEvent, type RefObject } from "react";
import { demo, desktop, homeRuntime, readPorts, duplicateName, engineLabel, checkConflicts, label, type Container, type Action } from "../inventory";

type Props = {
  settings?:Settings; events?:HistoryEntry[];
  copyFrom?:Container;
  namedVolumes?:string[];
  dialog: RefObject<HTMLDialogElement | null>;
  modal: Action | "create" | "rename" | "pause" | "resume" | "events" | "configure" | null;
  busy: boolean;
  /** What a running create is doing, such as downloading. */
  step?: string;
  close: () => void;
  submit: (event: FormEvent<HTMLFormElement>) => void;
  sources: Runtime[];
  rows: Container[];
  row: Container | undefined;
  server: string;
  error: string;
};

const descriptions = {
  rename:"Choose a unique container name. References to the old name may stop working.",
  pause:"Freeze processes until resumed. Connections may time out.",
  resume:"Continue the frozen processes.",
  events:"Last 24 hours, newest first. The engine may retain fewer events. Up to 100 lifecycle events are shown.",
  configure: "Review the current settings. Changes apply directly to this container.",
  create: "An image is a packaged app. A container runs it, separate from the rest of your computer.",
  stop: "Requests to the published port may fail until the container starts again.",
  restart: "Existing connections may close while the container restarts.",
  start: "Run the configured process on the selected engine.",
  remove: "Delete this container from the selected engine. Its writable layer is lost. Volumes are kept.",
};

const verbs: Record<string,string> = { remove: "Delete" };
const progress: Record<string,string> = { stop:"Stopping…", start:"Starting…", restart:"Restarting…", remove:"Deleting…", create:"Creating…" };

function CreateFields({ rows, target,copyFrom,namedVolumes,settings }: { settings?:Settings; namedVolumes?:string[]; copyFrom?: Container; rows: Container[]; target: Runtime }) {
  const [volumes,editVolumes]=useState("");
  const [name,rename]=useState(settings ? copyFrom!.name : copyFrom ? duplicateName(copyFrom.name,rows) : "");
  const kept=settings?.kept;
  // Follows the image until the user types a name.
  const [named,own]=useState(!!copyFrom);
  const [typing,type]=useState(!copyFrom && !target.images.length);
  const taken=rows.filter(r=>!desktop || r.runtime?.engine===target.engine && r.runtime?.server===target.server).map(r=>r.name);
  const [check, setCheck] = useState<{name?:string; port?:string; clear?:boolean}>({});
  return (
    <fieldset className="create-fields" onChange={() => setCheck({})}>
      <label className="field">Image
        {copyFrom ? <><input readOnly className="mono" value={copyFrom.image}/>
          <input type="hidden" name="image" value={copyFrom.image}/></> :
        typing ? <input className="mono" required name="image" autoFocus pattern="[A-Za-z0-9][A-Za-z0-9._:\/\-]*" spellCheck={false} autoComplete="off" placeholder="Like nginx:alpine"
          onChange={e=>{ if (!named) rename(e.target.value ? nameFor(e.target.value,taken) : ""); }}/> :
        <Select required name="image" className="mono" onChange={e=>{ if (!named) rename(e.target.value ? nameFor(e.target.value,taken) : ""); }}>
          <option value="">Choose an image</option>
          {target.images.map(i => <option key={i}>{i}</option>)}
        </Select>}
      </label>
      {!copyFrom && <div className="image-source"><small>{typing ? "Downloads from Docker Hub if this computer does not have it." : "Images already on this engine."}</small>
        {!!target.images.length && <button type="button" className="link" onClick={()=>{ type(!typing); if (!named) rename(""); }}>{typing ? "Choose a downloaded image" : "Download another image"}</button>}</div>}
      <label className="field">Container name
        <input className="mono" aria-invalid={!!check.name} value={name} onChange={e=>{ rename(e.target.value); own(!!e.target.value); }} required name="name" pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{1,127}" placeholder="Filled in from the image" />
        {check.name && <small className="invalid" role="alert">{check.name}</small>}
      </label>
      <PortFields source={copyFrom} rows={rows} editing={settings && (settings.ports ?? [])}/>
      {check.port && <small className="invalid" role="alert">{check.port}</small>}
      <div className="create-check">
        <span>{check.clear ? <b role="status">Name and ports are free</b> : settings ? isRemote(target) ? "New ports bind to 127.0.0.1 on the remote host" : "New ports open on this computer only" : isRemote(target) ? "Binds to 127.0.0.1 on the remote host" : "Only this computer can open it"}</span>
        <button type="button" className="link" onClick={e => {
          const form = e.currentTarget.form!;
          if (!form.reportValidity()) return;
          const values = new FormData(form);
          try {
            const ports=readPorts(values);
            const name = String(values.get("name"));
            const destination = desktop ? target : undefined;
            const taken = checkConflicts(rows, name, "", destination, "tcp", settings ? copyFrom : undefined) && "The name is already in use on " + target.label;
            const port = ports.map(p => checkConflicts(rows, "", String(p.host), destination,
              p.protocol, settings ? copyFrom : undefined)).find(Boolean)?.replace(/\.$/, "");
            setCheck({ name: taken || undefined, port, clear: !taken && !port });
          } catch(error) {setCheck({ port: (error as Error).message })}
        }}>Check name and ports</button>
      </div>
      {kept && !!(kept.mounts.length || kept.networks.length || kept.hidden.length) && <section className="edit-kept" aria-label="Stays the same">
        <h2>Stays the same</h2>
        <Facts items={([["Volumes and folders", kept.mounts], ["Networks", kept.networks], ["Long values", kept.hidden]] as [string, string[]][])
          .filter(([, list]) => list.length).map(([label, list]) => [label, list.map(line => <span key={line} className="block">{line}</span>)])}/>
      </section>}
      <details open={!!settings} className="fold"><summary>{settings ? "Environment variables and more volumes" : "Environment variables and named volumes"}<Icon name="chevron" size={14}/></summary>
        <label className="field">Environment variables
          <textarea rows={3} name="environment" defaultValue={settings?.environment?.join("\n")} autoComplete="off" spellCheck={false} placeholder="APP_MODE=production" />
        </label>
        <p>One NAME=value per line. Values are visible in container configuration. Avoid secrets.</p>
        <label className="field">{settings ? "Add or swap a named volume" : "Named volumes"}
          <textarea value={volumes} onChange={e=>editVolumes(e.target.value)} rows={3} name="volumes" spellCheck={false} placeholder={"app-data:/data\napp-config:/config:ro"} />
        </label>
        {copyFrom && !settings && !!namedVolumes?.length && <>
          <p>Share an existing volume read-only. The copy will see its data.</p>
          {namedVolumes.map(v=><button className="plain text-mint" type="button" key={v}
            disabled={volumes.split("\n").includes(v)} onClick={()=>editVolumes([volumes.trim(),v].filter(Boolean).join("\n"))}>+ {v}</button>)}
        </>}
        <p>One name:/path per line. Missing volumes are created. Append :ro for read-only access.{settings && " Use the path of a volume above to put another one in its place."}</p>
      </details>
      <details className="fold" open={!!copyFrom && !settings}><summary>Resource limits and restart<Icon name="chevron" size={14}/></summary>
        <LimitFields limits={copyFrom?.limits} affinityUnavailable={target.connection?.affinity_unavailable}/>
      </details>
      <ExtraFields settings={settings} remote={isRemote(target)}/>
      <details className="fold"><summary>Startup command and working directory<Icon name="chevron" size={14}/></summary>
        {kept?.command ? <p>The startup command has several lines, so it cannot be changed here. It stays as it is.</p> : <>
        <label className="field">Entrypoint executable<input name="entrypoint" defaultValue={settings?.entrypoint??""} placeholder="/bin/sh"/></label>
        <label className="field">Command and arguments
          <textarea name="command" defaultValue={settings?.command?.join("\n")} rows={3} spellCheck={false} placeholder={"sleep\n300"}/>
        </label>
        <p>One argument per line. No shell expansion. Overrides are visible in process listings, so avoid secrets.</p></>}
        <label className="field">Working directory<input name="workdir" defaultValue={settings?.workdir??""} pattern="/.*" placeholder="/app"/></label>
      </details>
    </fieldset>
  );
}

export function ContainerDialog({ settings,events,namedVolumes,copyFrom,dialog, modal, step, busy, close, submit, sources, rows, row, server, error }: Props) {
  const [start, startNow] = useState(true);
  const verb = verbs[modal ?? ""] ?? label(modal ?? "");
  const target = copyFrom ? copyFrom.runtime ?? sources[0] : homeRuntime(sources);
  return (
    <dialog ref={dialog} aria-labelledby="action-title" className="sheet" data-wide={modal === "create" || modal === "configure"}
      onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
      {modal && <form key={modal} onSubmit={submit}>
        <div className="sheet-body">
          <h1 id="action-title">{settings ? "Edit "+copyFrom?.name : copyFrom ? "Duplicate "+copyFrom.name : modal==="events" ? "Event history" : verb + " container"}</h1>
          <p>{settings ? (["running","restarting"].includes(copyFrom?.state ?? "") ? "Change what you need. The container restarts with the new settings and keeps its volumes, networks and everything else. If it cannot start, the old settings come back." : "Change what you need. The container keeps its volumes, networks and everything else, and stays stopped.") : copyFrom ? "Creates a stopped copy with the original image and suggested limits. Startup, environment, data, networks and ports are excluded unless configured below." : descriptions[modal]}</p>
          {modal === "create" ? <div className="create-form">
            <input type="hidden" name="runtime" value={target?.engine ?? ""}/>
            {!copyFrom && <Destination target={target}/>}
            {target && <CreateFields settings={settings} namedVolumes={namedVolumes} copyFrom={copyFrom} key={target.engine} rows={rows} target={target} />}
            {!copyFrom && target?.images_unavailable && <div className="banner banner-amber"><Icon name="info" size={16}/>Cannot read the local image list. Refresh before creating a container.</div>}
          </div> :
            modal === "events" ? row && <EventTimeline key={row.id} row={row} events={events ?? []}/> : modal === "rename" ? <label className="field mt-5">New name for {row?.name}
              <input className="mono" name="newName" required defaultValue={row?.name} pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{1,127}"/>
            </label> : modal === "configure" ? <div className="create-form">
              <Facts items={[["Engine", row?.runtime?.label ?? engineLabel], ["Container", row?.name]]}/>
              <LimitFields limits={row?.limits} editing affinityUnavailable={row?.runtime?.connection?.affinity_unavailable}/>
              {row?.compose_project && <small className="text-muted">Compose can overwrite these changes when recreating the service.</small>}
            </div> :
            <Facts items={[["Engine", <span className="inline" title={row?.runtime?.server ?? server}>{demo ? "Demo" : row?.runtime?.label ?? engineLabel}</span>],
              ["Container", row?.name], ["ID", <span className="inline" title={row?.id}>{row?.id.slice(0,12)}</span>]]}/>}
          {error && <div role="alert" className="banner banner-danger"><Icon name="info" size={16}/>{error}</div>}
          {busy && ["stop","restart","remove","start"].includes(modal) && <div className="banner banner-amber" role="status"><Icon name="info" size={16}/><strong>{verb} requested, waiting for the engine</strong></div>}
        </div>
        <div className="sheet-actions">
          {modal === "create" && !copyFrom && <><label className="start-now"><input type="checkbox" className="sl-check" name="start" checked={start} onChange={e => startNow(e.target.checked)}/>Start it now</label><div className="spacer"/></>}
          <button type="button" className="btn" disabled={busy} onClick={close}>{modal==="events"?"Close":"Cancel"}</button>
          <button hidden={modal==="events"} disabled={busy || (modal === "create" && (!target || (!copyFrom && !!target.images_unavailable)))}
            className={"btn " + (modal === "remove" || modal === "stop" ? "danger" : "primary")}>
            {busy ? step || (progress[modal] ?? "Working…") : settings ? "Save changes" : modal==="configure" ? "Apply" : modal==="create" && !copyFrom && start ? "Create and start" : verb}
          </button>
        </div>
      </form>}
    </dialog>
  );
}

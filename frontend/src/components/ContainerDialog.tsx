import { EventTimeline } from "./EventTimeline";
import type { Settings, HistoryEntry } from "../domain/containers";
import { ExtraFields, LimitFields, PortFields } from "./ContainerOptions";
import { Facts } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { Select } from "./Select";
import { isRemote, type Runtime } from "../domain/runtimes";
import { useState, type FormEvent, type RefObject } from "react";
import { demo, desktop, readPorts, duplicateName, engineLabel, checkConflicts, label, type Container, type Action } from "../inventory";

type Props = {
  settings?:Settings; events?:HistoryEntry[];
  copyFrom?:Container;
  namedVolumes?:string[];
  dialog: RefObject<HTMLDialogElement | null>;
  modal: Action | "create" | "rename" | "pause" | "resume" | "events" | "configure" | null;
  busy: boolean;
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
  create: "Choose a runtime and an image it already has",
  stop: "Requests to the published port may fail until the container starts again.",
  restart: "Existing connections may close while the container restarts.",
  start: "Run the configured process on the selected engine.",
  remove: "Remove this container from the selected engine. Its writable layer is lost. Volumes are kept.",
};

const progress: Record<string,string> = { stop:"Stopping…", start:"Starting…", restart:"Restarting…", remove:"Removing…", create:"Creating…" };

function CreateFields({ rows, target,copyFrom,namedVolumes,settings }: { settings?:Settings; namedVolumes?:string[]; copyFrom?: Container; rows: Container[]; target: Runtime }) {
  const [volumes,editVolumes]=useState("");
  const [check, setCheck] = useState<{name?:string; port?:string; clear?:boolean}>({});
  return (
    <fieldset className="create-fields" onChange={() => setCheck({})}>
      <label className="field">Local image
        {copyFrom ? <><input readOnly className="mono" value={copyFrom.image}/>
          <input type="hidden" name="image" value={copyFrom.image}/></> :
        <Select required name="image" className="mono">
          <option value="">Select a local tag</option>
          {target.images.map(i => <option key={i}>{i}</option>)}
        </Select>}
      </label>
      <label className="field">Container name
        <input className="mono" aria-invalid={!!check.name} defaultValue={copyFrom && duplicateName(copyFrom.name,rows)} required name="name" pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{1,127}" placeholder="fixture-check" />
        {check.name && <small className="invalid" role="alert">{check.name}</small>}
      </label>
      <PortFields source={copyFrom} rows={rows} recreate={!!settings}/>
      {check.port && <small className="invalid" role="alert">{check.port}</small>}
      <div className="create-check">
        <span>{check.clear ? <b role="status">No conflicts in this snapshot</b> : isRemote(target) ? "Binds to 127.0.0.1 on the remote host" : "Binds to 127.0.0.1 only"}</span>
        <button type="button" className="link" onClick={e => {
          const form = e.currentTarget.form!;
          if (!form.reportValidity()) return;
          const values = new FormData(form);
          try {
            const ports=readPorts(values);
            const name = String(values.get("name"));
            const destination = desktop ? target : undefined;
            const taken = checkConflicts(rows, name, "", destination) && "The name is already in use on " + target.label;
            const port = ports.map(p => checkConflicts(rows, "", String(p.host), destination,
              p.protocol, settings ? copyFrom : undefined)).find(Boolean)?.replace(/\.$/, "");
            setCheck({ name: taken || undefined, port, clear: !taken && !port });
          } catch(error) {setCheck({ port: (error as Error).message })}
        }}>Check conflicts</button>
      </div>
      <details open={!!settings} className="fold"><summary>Environment variables and named volumes<Icon name="chevron" size={14}/></summary>
        <label className="field">Environment variables
          <textarea rows={3} name="environment" defaultValue={settings?.environment?.join("\n")} autoComplete="off" spellCheck={false} placeholder="APP_MODE=production" />
        </label>
        <p>One NAME=value per line. Values are visible in container configuration. Avoid secrets.</p>
        <label className="field">Named volumes
          <textarea value={volumes} onChange={e=>editVolumes(e.target.value)} rows={3} name="volumes" spellCheck={false} placeholder={"app-data:/data\napp-config:/config:ro"} />
        </label>
        {copyFrom && !!namedVolumes?.length && <>
          <p>Share an existing volume read-only. The copy will see its data.</p>
          {namedVolumes.map(v=><button className="plain text-mint" type="button" key={v}
            disabled={volumes.split("\n").includes(v)} onClick={()=>editVolumes([volumes.trim(),v].filter(Boolean).join("\n"))}>+ {v}</button>)}
        </>}
        <p>One name:/path per line. Missing volumes are created. Append :ro for read-only access.</p>
      </details>
      <details className="fold" open={!!copyFrom}><summary>Resource limits and restart<Icon name="chevron" size={14}/></summary>
        <LimitFields limits={copyFrom?.limits} affinityUnavailable={target.connection?.affinity_unavailable}/>
      </details>
      <ExtraFields settings={settings} remote={isRemote(target)}/>
      <details open={!!settings} className="fold"><summary>Startup command and working directory<Icon name="chevron" size={14}/></summary>
        <label className="field">Entrypoint executable<input name="entrypoint" defaultValue={settings?.entrypoint??""} placeholder="/bin/sh"/></label>
        <label className="field">Command and arguments
          <textarea name="command" defaultValue={settings?.command?.join("\n")} rows={3} spellCheck={false} placeholder={"sleep\n300"}/>
        </label>
        <p>One argument per line. No shell expansion. Overrides are visible in process listings, so avoid secrets.</p>
        <label className="field">Working directory<input name="workdir" defaultValue={settings?.workdir??""} pattern="/.*" placeholder="/app"/></label>
      </details>
    </fieldset>
  );
}

export function ContainerDialog({ settings,events,namedVolumes,copyFrom,dialog, modal, busy, close, submit, sources, rows, row, server, error }: Props) {
  const [destination, choose] = useState("");
  const target = copyFrom ? copyFrom.runtime ?? sources[0] : sources.find(s => s.engine === destination) ?? (sources.length === 1 ? sources[0] : undefined);
  return (
    <dialog ref={dialog} aria-labelledby="action-title" className="sheet" data-wide={modal === "create" || modal === "configure"}
      onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
      {modal && <form key={modal} onSubmit={submit}>
        <div className="sheet-body">
          <h1 id="action-title">{settings ? "Edit and recreate "+copyFrom?.name : copyFrom ? "Duplicate "+copyFrom.name : modal==="events" ? "Event history" : label(modal) + " container"}</h1>
          <p>{settings ? "Review sensitive values before creating a stopped replacement under a new name. The original stays intact. Ports use loopback. Re-add mounts manually. Custom networks, privileges, writable data and non-shell probes are excluded." : copyFrom ? "Creates a stopped copy with the original image and suggested limits. Startup, environment, data, networks and ports are excluded unless configured below." : descriptions[modal]}</p>
          {modal === "create" ? <div className="create-form">
            {copyFrom ? <input type="hidden" name="runtime" value={target?.engine ?? ""}/> : <label className="field">Runtime
              <Select name="runtime" required value={target?.engine ?? ""} onChange={e => choose(e.target.value)}>
                <option value="" disabled>Choose a runtime</option>
                {sources.map(s => <option key={s.engine} value={s.engine}>{s.label}</option>)}
              </Select>
            </label>}
            {target && <CreateFields settings={settings} namedVolumes={namedVolumes} copyFrom={copyFrom} key={target.engine} rows={rows} target={target} />}
            {!copyFrom && target && !target.images.length && <div className="banner banner-amber"><Icon name="info" size={16}/>{target.images_unavailable ? "Cannot read the local image list. Refresh before creating a container." : "No tagged images on this runtime. Pull an image first, then refresh."}</div>}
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
          {busy && ["stop","restart","remove","start"].includes(modal) && <div className="banner banner-amber" role="status"><Icon name="info" size={16}/><strong>{label(modal)} requested, waiting for the engine</strong></div>}
        </div>
        <div className="sheet-actions">
          <button type="button" className="btn" disabled={busy} onClick={close}>{modal==="events"?"Close":"Cancel"}</button>
          <button hidden={modal==="events"} disabled={busy || (modal === "create" && (!target || (!copyFrom && !target.images.length)))}
            className={"btn " + (modal === "remove" || modal === "stop" ? "danger" : "primary")}>
            {busy ? progress[modal] ?? "Working…" : modal==="configure" ? "Apply" : label(modal)}
          </button>
        </div>
      </form>}
    </dialog>
  );
}

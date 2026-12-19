import type { Settings, HistoryEntry } from "../domain/containers";
import { ExtraFields, LimitFields, PortFields } from "./ContainerOptions";
import { Select } from "./Select";
import type { Runtime } from "../domain/runtimes";
import { useState, type FormEvent, type RefObject } from "react";
import { desktop, readPorts, duplicateName, engineLabel, checkConflicts, label, type Container, type Action } from "../inventory";

type Props = {
  settings?:Settings; events?:HistoryEntry[];
  copyFrom?:Container;
  namedVolumes?:string[];
  dialog: RefObject<HTMLDialogElement | null>;
  modal: Action | "create" | "rename" | "pause" | "resume" | "events" | "configure" | "reset" | null;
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
  create: "Choose a runtime and an image it already has.",
  reset: "Restore the sample containers and clear demo history.",
  stop: "Requests to the published port may fail until the service starts again.",
  restart: "Active connections may be interrupted while the service restarts.",
  start: "Run the configured process on the selected engine.",
  remove: "The writable layer will be lost. Volumes are retained.",
};

function CreateFields({ rows, target,copyFrom,namedVolumes,settings }: { settings?:Settings; namedVolumes?:string[]; copyFrom?: Container; rows: Container[]; target: Runtime }) {
  const [volumes,editVolumes]=useState("");
  const [check, setCheck] = useState("");
  return (
    <fieldset className="grid gap-3 [&_label]:grid [&_label]:gap-1 [&_input]:h-9 [&_input]:font-mono"
      onChange={() => setCheck("")}>
      <label>Local image
        {copyFrom ? <><span className="break-all">{copyFrom.image} · {target.label}</span>
          <input type="hidden" name="image" value={copyFrom.image}/></> :
        <Select required name="image" className="h-9 font-mono">
          <option value="">Select a local tag</option>
          {target.images.map(i => <option key={i}>{i}</option>)}
        </Select>}
      </label>
      <label>Container name
        <input defaultValue={copyFrom && duplicateName(copyFrom.name,rows)} required name="name" pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{1,127}" placeholder="fixture-check" />
      </label>
      <PortFields source={copyFrom} rows={rows} recreate={!!settings}/>
      <div className="flex items-center justify-between text-soft">
        Loopback binding · 127.0.0.1
        <button type="button" className="plain text-mint" onClick={e => {
          const form = e.currentTarget.form!;
          if (!form.reportValidity()) return;
          const values = new FormData(form);
          try {
            const ports=readPorts(values);
            const name = String(values.get("name"));
            const destination = desktop ? target : undefined;
            const conflict = checkConflicts(rows, name, "", destination) ||
              ports.map(p => checkConflicts(rows, name, String(p.host), destination,
                p.protocol, settings ? copyFrom : undefined)).find(Boolean);
            setCheck(conflict || "No conflicts in this snapshot.");
          } catch(error) {setCheck((error as Error).message)}
        }}>Check conflicts</button>
      </div>
      {check && <div role="status" className={check.startsWith("No conflicts") ? "text-mint" : "text-danger"}>{check}</div>}
      <LimitFields limits={copyFrom?.limits} affinityUnavailable={target.connection?.affinity_unavailable}/>
      <ExtraFields settings={settings}/>
      <details open={!!settings} className="rounded-xl border border-edge p-3">
        <summary className="cursor-pointer text-mint">Startup command and working directory</summary>
        <label className="mt-3">Entrypoint executable<input name="entrypoint" defaultValue={settings?.entrypoint??""} placeholder="/bin/sh"/></label>
        <label className="mt-3">Command and arguments
          <textarea name="command" defaultValue={settings?.command?.join("\n")} className="h-24 py-2 font-mono" spellCheck={false} placeholder={"sleep\n300"}/>
        </label>
        <p className="mx-0 text-sm">One argument per line. No shell expansion. Overrides are visible in process listings, so avoid secrets.</p>
        <label>Working directory<input name="workdir" defaultValue={settings?.workdir??""} pattern="/.*" placeholder="/app"/></label>
      </details>
      <details open={!!settings} className="rounded-xl border border-edge p-3">
        <summary className="cursor-pointer text-mint">Environment variables and named volumes</summary>
        <label className="mt-4">Environment variables
          <textarea className="h-24 py-2 font-mono" name="environment" defaultValue={settings?.environment?.join("\n")} autoComplete="off" spellCheck={false} placeholder="APP_MODE=production" />
        </label>
        <p className="mx-0 text-sm">One NAME=value per line. Values are visible in container configuration. Avoid secrets.</p>
        <label>Named volumes
          <textarea value={volumes} onChange={e=>editVolumes(e.target.value)} className="h-24 py-2 font-mono" name="volumes" spellCheck={false} placeholder={"app-data:/data\napp-config:/config:ro"} />
        </label>
        {copyFrom && !!namedVolumes?.length && <>
          <p className="mx-0 text-sm">Share an existing volume read-only. The copy will see its data.</p>
          {namedVolumes.map(v=><button className="plain text-mint" type="button" key={v}
            disabled={volumes.split("\n").includes(v)} onClick={()=>editVolumes([volumes.trim(),v].filter(Boolean).join("\n"))}>+ {v}</button>)}
        </>}
        <p className="mx-0 text-sm">One name:/path per line. Missing volumes are created. Append :ro for read-only access.</p>
      </details>
    </fieldset>
  );
}

export function ContainerDialog({ settings,events,namedVolumes,copyFrom,dialog, modal, busy, close, submit, sources, rows, row, server, error }: Props) {
  const [destination, choose] = useState("");
  const target = copyFrom ? copyFrom.runtime ?? sources[0] : sources.find(s => s.engine === destination) ?? (sources.length === 1 ? sources[0] : undefined);
  return (
    <dialog ref={dialog} aria-labelledby="action-title"
      className="m-auto max-h-[90vh] overflow-y-auto w-[520px] rounded-[10px] border border-edge bg-raised text-ink shadow-xl backdrop:bg-[#03090fb3]"
      onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
      {modal && <form key={modal} onSubmit={submit} className="flex flex-col gap-4 px-6 pt-5 [&_input]:min-w-0 [&_textarea]:min-w-0">
        <div>
          <h1 id="action-title">{settings ? "Edit and recreate "+copyFrom?.name : copyFrom ? "Duplicate "+copyFrom.name : modal==="events" ? "Event history" : modal === "reset" ? "Reset demo data" : label(modal) + " container"}</h1>
          <p className="mx-0 mt-2 mb-0">{settings ? "Review sensitive values before creating a stopped replacement under a new name. The original stays intact. Ports use loopback. Re-add mounts manually. Custom networks, privileges, writable data and non-shell probes are excluded." : copyFrom ? "Creates a stopped copy with the original image and suggested limits. Startup, environment, data, networks and ports are excluded unless configured below." : descriptions[modal]}</p>
        </div>
        {modal === "create" ? <>
          {copyFrom ? <input type="hidden" name="runtime" value={target?.engine ?? ""}/> : <label className="grid gap-1">Runtime
            <Select name="runtime" required value={target?.engine ?? ""} onChange={e => choose(e.target.value)}>
              <option value="" disabled>Choose a runtime</option>
              {sources.map(s => <option key={s.engine} value={s.engine}>{s.label}</option>)}
            </Select>
          </label>}
          {target && <CreateFields settings={settings} namedVolumes={namedVolumes} copyFrom={copyFrom} key={target.engine} rows={rows} target={target} />}
          {!copyFrom && target && !target.images.length && <p>{target.images_unavailable ? "Cannot read the local image list. Refresh before creating a container." : "No tagged images on this runtime. Pull an image first, then refresh."}</p>}
        </> :
          modal === "events" ? <div>
            <strong>{row?.name}</strong>
            {!events?.length && <p>No retained lifecycle events in this window.</p>}
            {events?.map((e,i)=><div key={i} className="flex justify-between border-b border-edge py-2"><time>{new Date(e.time*1000).toLocaleString()}</time><span className="text-mint">{e.action}</span></div>)}
          </div> : modal === "rename" ? <label>New name for {row?.name}
            <input className="mt-2 w-full" name="newName" required defaultValue={row?.name} pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{1,127}"/>
          </label> : modal === "configure" ? <>
            <strong className="wrap-anywhere">{row?.name} · {row?.runtime?.label ?? engineLabel}</strong>
            <LimitFields limits={row?.limits} editing affinityUnavailable={row?.runtime?.connection?.affinity_unavailable}/>
            {row?.compose_project && <small>Compose can overwrite these changes when recreating the service.</small>}
          </> : modal === "reset" ? <p className="mx-0">Only the demo workspace will be reset.</p> :
          <dl className="grid grid-cols-[120px_1fr] gap-y-4 rounded-md border border-edge bg-panel p-5 text-soft [&_dd]:text-ink">
            <dt>Engine</dt><dd title={row?.runtime?.server ?? server}>{row?.runtime?.label ?? engineLabel}</dd>
            <dt>Service</dt><dd className="wrap-anywhere">{row?.name}</dd>
            <dt>Container ID</dt><dd title={row?.id}>{row?.id.slice(0,12)}</dd>
          </dl>}
        {error && <div role="alert" className="text-danger wrap-anywhere">{error}</div>}
        <div className="sticky bottom-0 flex justify-end gap-2 border-t border-edge bg-raised py-3 [&_button]:h-9">
          <button type="button" className="w-[88px]" disabled={busy} onClick={close}>{modal==="events"?"Close":"Cancel"}</button>
          <button hidden={modal==="events"} disabled={busy || (modal === "create" && (!target || (!copyFrom && !target.images.length)))} className={modal === "remove" ? "w-28 bg-danger font-semibold text-canvas" : "primary w-28"}>
            {busy ? "Working…" : modal === "reset" ? "Reset demo" : modal==="configure" ? "Apply" : label(modal)}
          </button>
        </div>
      </form>}
    </dialog>
  );
}

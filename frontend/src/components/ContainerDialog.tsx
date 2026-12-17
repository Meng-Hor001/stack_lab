import { Select } from "./Select";
import type { Runtime } from "../domain/runtimes";
import { useState, type FormEvent, type RefObject } from "react";
import { desktop, engineLabel, checkConflicts, label, type Container, type Action } from "../inventory";

type Props = {
  dialog: RefObject<HTMLDialogElement | null>;
  modal: Action | "create" | "reset" | null;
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
  create: "Choose a runtime and an image it already has.",
  reset: "Restore the sample containers and clear demo history.",
  stop: "Requests to the published port may fail until the service starts again.",
  restart: "Active connections may be interrupted while the service restarts.",
  start: "Run the configured process on the selected engine.",
  remove: "The writable layer will be lost. Volumes are retained.",
};

function CreateFields({ rows, images }: { rows: Container[]; images: string[] }) {
  const [check, setCheck] = useState("");
  return (
    <fieldset className="grid gap-3 [&_label]:grid [&_label]:gap-1 [&_input]:h-9 [&_input]:font-mono"
      onChange={() => setCheck("")}>
      <label>Local image
        <Select required name="image" className="h-9 font-mono">
          <option value="">Select a local tag</option>
          {images.map(i => <option key={i}>{i}</option>)}
        </Select>
      </label>
      <label>Container name
        <input required name="name" pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{1,127}" placeholder="fixture-check" />
      </label>
      <div className="grid grid-cols-2 gap-4">
        {["host", "target"].map((k, i) => (
          <label key={k}>{i ? "Container" : "Host"} port · optional
            <input type="number" min="1" max="65535" name={k} placeholder={i ? "8000" : "18082"} />
          </label>
        ))}
      </div>
      <div className="flex items-center justify-between text-soft">
        Loopback binding · 127.0.0.1
        <button type="button" className="plain text-mint" onClick={e => {
          const form = e.currentTarget.form!;
          if (!form.reportValidity()) return;
          const values = new FormData(form);
          const port = String(values.get("host") || "");
          setCheck(!!port !== !!values.get("target") ? "Enter both ports or leave both empty." :
            checkConflicts(rows, String(values.get("name")), port) || "No conflicts in this snapshot.");
        }}>Check conflicts</button>
      </div>
      <details className="rounded-xl border border-edge p-3">
        <summary className="cursor-pointer text-mint">Environment variables and named volumes</summary>
        <label className="mt-4">Environment variables
          <textarea className="h-24 py-2 font-mono" name="environment" spellCheck={false} placeholder="APP_MODE=production" />
        </label>
        <p className="mx-0 text-sm">One NAME=value per line. Values are visible in container configuration. Avoid secrets.</p>
        <label>Named volumes
          <textarea className="h-24 py-2 font-mono" name="volumes" spellCheck={false} placeholder={"app-data:/data\napp-config:/config:ro"} />
        </label>
        <p className="mx-0 text-sm">One name:/path per line. Missing volumes are created. Append :ro for read-only access.</p>
      </details>
      {check && <div role="status" className={check.startsWith("No conflicts") ? "text-mint" : "text-danger"}>{check}</div>}
    </fieldset>
  );
}

export function ContainerDialog({ dialog, modal, busy, close, submit, sources, rows, row, server, error }: Props) {
  const [destination, choose] = useState("");
  const target = sources.find(s => s.engine === destination) ?? (sources.length === 1 ? sources[0] : undefined);
  return (
    <dialog ref={dialog} aria-labelledby="action-title"
      className="m-auto w-[520px] rounded-[10px] border border-edge bg-raised text-ink shadow-xl backdrop:bg-[#03090fb3]"
      onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
      {modal && <form key={modal} onSubmit={submit} className="flex flex-col gap-4 px-6 pt-5 pb-3.5">
        <div>
          <h1 id="action-title">{modal === "reset" ? "Reset demo data" : label(modal) + " container"}</h1>
          <p className="mx-0 mt-2 mb-0">{descriptions[modal]}</p>
        </div>
        {modal === "create" ? <>
          <label className="grid gap-1">Runtime
            <Select name="runtime" required value={target?.engine ?? ""} onChange={e => choose(e.target.value)}>
              <option value="" disabled>Choose a runtime</option>
              {sources.map(s => <option key={s.engine} value={s.engine}>{s.label}</option>)}
            </Select>
          </label>
          {target && <CreateFields key={target.engine} rows={desktop ? rows.filter(r => r.runtime === target) : rows} images={target.images} />}
          {target && !target.images.length && <p>{target.images_unavailable ? "Cannot read the local image list. Refresh before creating a container." : "No tagged images on this runtime. Pull an image first, then refresh."}</p>}
        </> :
          modal === "reset" ? <p className="mx-0">Only the demo workspace will be reset.</p> :
          <dl className="grid grid-cols-[120px_1fr] gap-y-4 rounded-md border border-edge bg-panel p-5 text-soft [&_dd]:text-ink">
            <dt>Engine</dt><dd title={row?.runtime?.server ?? server}>{row?.runtime?.label ?? engineLabel}</dd>
            <dt>Service</dt><dd className="wrap-anywhere">{row?.name}</dd>
            <dt>Container ID</dt><dd title={row?.id}>{row?.id.slice(0,12)}</dd>
          </dl>}
        {error && <div role="alert" className="text-danger wrap-anywhere">{error}</div>}
        <div className="flex justify-end gap-2 border-t border-edge pt-3 [&_button]:h-9">
          <button type="button" className="w-[88px]" disabled={busy} onClick={close}>Cancel</button>
          <button disabled={busy || (modal === "create" && !target?.images.length)} className={modal === "remove" ? "w-28 bg-danger font-semibold text-canvas" : "primary w-28"}>
            {busy ? "Working…" : modal === "reset" ? "Reset demo" : label(modal)}
          </button>
        </div>
      </form>}
    </dialog>
  );
}

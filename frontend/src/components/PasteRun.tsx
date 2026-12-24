import { useEffect, useMemo, useRef, useState } from "react";
import { composeFile, localImage, maskRun, readRun, type RunPlan } from "../domain/dockerRun";
import { isRemote, type Runtime } from "../domain/runtimes";
import { checkConflicts, desktop, exportCollection, type Container } from "../inventory";
import { commandError } from "../ipc/errors";
import { Icon } from "./Icon";
import { Select } from "./Select";

const plural = (count: number, one: string) => count + " " + one + (count === 1 ? "" : "s");

export function PasteRun({ sources, rows, volumes, busy, create, close }: {
  sources: Runtime[]; rows: Container[]; busy: string;
  /** Volume names on a runtime, when they could be read. */
  volumes: (source: Runtime) => string[] | undefined;
  /** Resolves to a message when the container was not created. */
  create: (plan: RunPlan, source: Runtime, start: boolean) => Promise<string>; close: () => void;
}) {
  const [text, edit] = useState("");
  const [destination, choose] = useState("");
  const [problem, fail] = useState("");
  const [saved, tell] = useState("");
  const [start, startNow] = useState(true);
  const dialog = useRef<HTMLDialogElement>(null), cover = useRef<HTMLPreElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const target = sources.find(source => source.engine === destination) ?? sources[0];
  const names = rows.filter(row => !desktop || row.runtime?.engine === target?.engine && row.runtime?.server === target?.server).map(row => row.name).join("\n");
  const { plan, error } = useMemo<{ plan?: RunPlan; error?: string }>(() => {
    if (!text.trim()) return {};
    try { return { plan: readRun(text, names.split("\n")) }; } catch (reason) { return { error: (reason as Error).message }; }
  }, [text, names]);
  const mask = useMemo(() => maskRun(text), [text]);
  const draft = plan?.draft;
  const conflict = draft && target && (checkConflicts(rows, draft.name, "", desktop ? target : undefined) ||
    draft.ports?.map(p => checkConflicts(rows, "", String(p.host), desktop ? target : undefined, p.protocol)).find(Boolean));
  const missing = !!draft && !!target && !target.images_unavailable && !localImage(target.images, draft.image);
  const known = target && volumes(target);
  const facts: [string, string][] = !draft ? [] : [["Name", draft.name], ["Image", draft.image + (missing ? " (will download)" : "")],
    ...(draft.ports ?? []).map((p): [string, string] => ["Port", p.host + " to " + p.target + "/" + p.protocol]),
    ...(draft.volumes ?? []).map((v): [string, string] => ["Volume", v.name + (known && !known.includes(v.name) ? " (new)" : "") + (v.readonly ? ", read-only" : "")]),
    ...(draft.binds ?? []).map((v): [string, string] => ["Folder", v.name + " to " + v.destination + (v.readonly ? ", read-only" : "")]),
    ...(draft.environment?.length ? [["Variables", [draft.environment.length > plan!.secrets ? String(draft.environment.length - plan!.secrets) : "",
      plan!.secrets ? plural(plan!.secrets, "secret") + ", hidden" : ""].filter(Boolean).join(" and ")] as [string, string]] : []),
    ...(draft.entrypoint ? [["Entrypoint", draft.entrypoint] as [string, string]] : []),
    ...(draft.command?.length ? [["Command", plural(draft.command.length, "argument")] as [string, string]] : []),
    ...(draft.workdir ? [["Folder inside", draft.workdir] as [string, string]] : []),
    ...(draft.labels?.length ? [["Labels", String(draft.labels.length)] as [string, string]] : []),
    ...(draft.limits?.memory ? [["Memory", draft.limits.memory + " MiB at most"] as [string, string]] : []),
    ...(draft.limits?.swap ? [["RAM + swap", draft.limits.swap + " MiB at most"] as [string, string]] : []),
    ...(draft.limits?.cpu ? [["CPU", draft.limits.cpu / 1000 + " cores at most"] as [string, string]] : []),
    ...(draft.limits?.affinity ? [["CPU affinity", draft.limits.affinity] as [string, string]] : []),
    ...(draft.limits?.pids ? [["Processes", draft.limits.pids + " at most"] as [string, string]] : []),
    ["Restart", draft.limits?.restart ?? "no"]];
  async function save() {
    if (!plan) return;
    fail("");
    try {
      const document = composeFile(plan);
      if (desktop) await exportCollection(JSON.stringify({ format: "stacklab-compose-v1", document }));
      else {
        const link = window.document.createElement("a");
        link.href = URL.createObjectURL(new Blob([document], { type: "application/yaml" }));
        link.download = "compose.yaml";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }
      tell(plan.secrets ? "Saved without secret values. Set them before you start the project." : "Saved as compose.yaml.");
    } catch (reason) {
      const failure = commandError(reason);
      if (failure.code !== "cancelled") fail(failure.message);
    }
  }
  return <dialog ref={dialog} className="sheet paste-run" aria-labelledby="paste-title" onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <header><h2 id="paste-title">Paste a docker run command</h2>
      <button className="icon-btn" aria-label="Close" disabled={!!busy} onClick={close}><Icon name="close" size={16}/></button></header>
    <div className="paste-panes">
      <div><label htmlFor="paste-command">Command</label>
        <div className="paste-editor">
          <pre ref={cover} aria-hidden="true">{mask.image ? <>{mask.text.slice(0, mask.image.start)}<b>{mask.text.slice(mask.image.start, mask.image.end)}</b>{mask.text.slice(mask.image.end)}</> : mask.text}{"\n"}</pre>
          <textarea id="paste-command" autoFocus value={text} disabled={!!busy} spellCheck={false} autoComplete="off" placeholder={"docker run -d \\\n  --name orders-search \\\n  -p 7700:7700 \\\n  getmeili/meilisearch:v1.11"}
            onChange={e => { edit(e.target.value); fail(""); tell(""); }} onScroll={e => { if (cover.current) cover.current.scrollTop = e.currentTarget.scrollTop; }}/>
        </div>
        <p>Nothing runs until you confirm.</p></div>
      <div><h3>StackLab will create</h3>
        {sources.length > 1 && <label className="field">Runtime<Select aria-label="Runtime" value={target?.engine} disabled={!!busy} onChange={e => choose(e.target.value)}>
          {sources.map(source => <option key={source.engine} value={source.engine}>{source.label}</option>)}</Select></label>}
        {draft ? <dl>{facts.map(([name, value], i) => <div key={i}><dt>{name}</dt><dd title={value}>{value}</dd></div>)}</dl> :
          <p role={error ? "alert" : undefined} className={error ? "text-danger" : ""}>{error ?? "Paste a command to see what it creates."}</p>}
        {draft && (conflict ? <p className="paste-check text-danger" role="alert"><Icon name="info" size={16}/>{conflict}</p> :
          !!draft.ports?.length && <p className="paste-check text-mint" role="status"><Icon name="check" size={16}/>
            {isRemote(target) ? "No conflict with listed containers" : (draft.ports.length === 1 ? "Port " + draft.ports[0].host + " is" : "Ports are") + " not used by another container"}</p>)}
        {plan?.notes.map(note => <p key={note} className="paste-check"><Icon name="info" size={16}/>{note}</p>)}
        {problem && <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/>{problem}</div>}
        {saved && <p role="status" className="paste-check text-mint"><Icon name="check" size={16}/>{saved}</p>}</div>
    </div>
    <div className="sheet-actions"><button className="btn" disabled={!plan || !!busy} onClick={() => void save()}>Save as compose.yaml</button><div className="spacer"/>
      <label className="start-now"><input type="checkbox" className="sl-check" checked={start} disabled={!!busy} onChange={e => startNow(e.target.checked)}/>Start it now</label>
      <button className="btn" disabled={!!busy} onClick={close}>Cancel</button>
      <button className="btn primary" disabled={!plan || !!conflict || !target || !!busy} onClick={async () => {
        fail("");
        tell("");
        const message = await create(plan!, target, start);
        if (message) fail(message);
      }}>{busy || (start ? "Create and start" : "Create container")}</button></div>
  </dialog>;
}

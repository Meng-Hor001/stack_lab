import { useEffect, useRef, useState, type RefObject } from "react";
import { buildArguments, hubReference, rankResults, shortCount, suggestTag, withTag, type BuildFolder, type HubResult, type RegistryAccount, type RegistryAction } from "../domain/imageTools";
import { size, type ResourceRow } from "../domain/resources";
import { isRemote, mainRuntime, type Runtime } from "../domain/runtimes";
import { Destination } from "./Destination";
import { engine, imageSearch, pickBuildFolder, runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import { useTransfer } from "../state/useTransfer";
import { ConfirmDialog, Facts } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { Select } from "./Select";
import "./ImageTools.css";

function useSheet(open: boolean): RefObject<HTMLDialogElement | null> {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
    if (!open && ref.current?.open) ref.current.close();
  }, [open]);
  return ref;
}
/** Output of a running job. It follows new lines unless the reader scrolled up. */
function JobLog({ lines, label }: { lines: string[]; label: string }) {
  const box = useRef<HTMLPreElement>(null), follow = useRef(true);
  useEffect(() => { if (follow.current && box.current) box.current.scrollTop = box.current.scrollHeight; }, [lines]);
  return <pre ref={box} className="job-log" tabIndex={0} aria-label={label}
    onScroll={({ currentTarget: e }) => { follow.current = e.scrollHeight - e.scrollTop - e.clientHeight < 30; }}>{lines.join("\n") || "Waiting for output…"}</pre>;
}
const Problem = ({ text }: { text: string }) => text ? <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/>{text}</div> : null;

export function Registries({ sources, open, close }: { sources: Runtime[]; open: boolean; close: () => void }) {
  const [rows, show] = useState<RegistryAccount[]>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [removing, ask] = useState("");
  const sheet = useSheet(open);
  const engine = sources[0]?.engine;
  async function act(action: RegistryAction) {
    if (busy) return false;
    wait(true); fail("");
    try { show(await runtimeClient(engine ?? "native").registryAccounts(action)); return true; }
    catch (reason) { fail(commandError(reason).message); return false; }
    finally { wait(false); }
  }
  useEffect(() => { if (open) void act({ kind: "list" }); }, [open]);
  return <><dialog ref={sheet} className="sheet" aria-label="Registries" onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    {open && <form onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget, data = new FormData(form);
      if (await act({ kind: "save", host: String(data.get("host")), user: String(data.get("user")).trim(), password: String(data.get("password")) })) form.reset();
    }}>
      <div className="sheet-body">
        <h2>Registries</h2>
        <p>Sign in to download and push private images. Passwords stay in your system’s credential store.</p>
        {!!rows?.length && <div className="account-list">{rows.map(row => <div key={row.host}>
          <span>{row.host}<small>{row.user}</small></span>
          <button type="button" className="btn small" disabled={busy} aria-label={"Sign out of " + row.host} onClick={() => ask(row.host)}>Sign out</button>
        </div>)}</div>}
        <div className="sheet-fields">
          <label className="field">Registry<input className="mono" name="host" required maxLength={260} defaultValue="docker.io" list="registry-hosts" autoComplete="off" spellCheck={false}/></label>
          <datalist id="registry-hosts">{["docker.io", "ghcr.io", "registry.gitlab.com", "quay.io"].map(host => <option key={host} value={host}/>)}</datalist>
          <label className="field">User name<input name="user" required maxLength={256} autoComplete="off" spellCheck={false}/></label>
          <label className="field">Password or access token<input name="password" type="password" required maxLength={16384} autoComplete="off"/>
            <small>Use an access token if your registry offers one. You can cancel it later without changing your password.</small></label>
        </div>
        {!engine && <div className="banner banner-amber"><Icon name="info" size={16}/>Start an engine first. StackLab uses it to check the sign-in.</div>}
        <Problem text={error}/>
      </div>
      <div className="sheet-actions"><button type="button" className="btn" disabled={busy} onClick={close}>Close</button>
        <button className="btn primary" disabled={busy || !engine}>{busy && rows ? "Checking…" : "Sign in"}</button></div>
    </form>}
  </dialog>
  <ConfirmDialog open={!!removing} danger title={"Sign out of " + removing + "?"} confirm="Sign out" onClose={() => ask("")}
    description="StackLab forgets this password. Images you already downloaded stay." onConfirm={() => { ask(""); void act({ kind: "remove", host: removing }); }}/></>;
}

/** Finds a public image and one of its tags. Nothing is sent before the user presses Search. */
export function HubSearch({ choose }: { choose: (reference: string) => void }) {
  const [text, type] = useState("");
  const [rows, show] = useState<HubResult[]>();
  const [image, open] = useState("");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const turn = useRef(0);
  async function ask(name: string) {
    const mine = ++turn.current;
    wait(true); fail(""); show(undefined); open(name);
    try {
      const found = await imageSearch(name ? { kind: "tags", name } : { kind: "search", text });
      if (mine === turn.current) show(name ? found : rankResults(found));
    } catch (reason) { if (mine === turn.current) fail(commandError(reason).message); }
    finally { if (mine === turn.current) wait(false); }
  }
  const search = () => { if (text.trim().length > 1) void ask(""); };
  return <div className="hub-search">
    <div><label className="field">Search Docker Hub<input type="search" value={text} maxLength={100} placeholder="Like postgres" onChange={e => type(e.target.value)}
      onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); search(); } }}/></label>
      <button type="button" className="btn" disabled={busy || text.trim().length < 2} onClick={search}>Search</button></div>
    {busy && <p role="status">{image ? "Loading tags…" : "Searching…"}</p>}
    <Problem text={error}/>
    {image && <button type="button" className="link" onClick={() => void ask("")}><Icon name="chevronLeft" size={14}/>All results</button>}
    {rows && (rows.length ? <div className="hub-results" role="group" aria-label={image ? "Tags of " + image : "Search results"}>{rows.map(row => image ?
      <button type="button" key={row.name} onClick={() => choose(hubReference(image, row.name))}><b>{row.name}</b><small>{size(row.size || null)}</small></button> :
      <button type="button" key={row.name} onClick={() => { choose(hubReference(row.name, "latest")); void ask(row.name); }}>
        <b>{row.name}{row.official && <i>Official</i>}</b><small>{shortCount(row.pulls)} downloads</small>{row.detail && <span>{row.detail}</span>}</button>)}</div> :
      <p>{image ? "No tags found." : "No images found."}</p>)}
  </div>;
}

export function BuildImage({ sources, open, close, built }: { sources: Runtime[]; open: boolean; close: () => void; built: () => void }) {
  const local = sources.filter(s => !isRemote(s));
  const [folder, pick] = useState<BuildFolder>();
  const [file, choose] = useState("");
  const [tag, name] = useState("");
  const [stage, setStage] = useState("");
  const [args, setArgs] = useState("");
  const [fresh, setFresh] = useState(false);
  const [problem, warn] = useState("");
  const job = useTransfer();
  const sheet = useSheet(open);
  const chosen = mainRuntime(local, engine);
  async function browse() {
    warn("");
    try {
      const next = await pickBuildFolder();
      pick(next); choose(next.files[0]); name(suggestTag(next.name)); job.clear();
    } catch (reason) { const failure = commandError(reason); if (failure.code !== "cancelled") warn(failure.message); }
  }
  async function build() {
    if (!folder || !chosen) return;
    warn("");
    let values: [string, string][];
    try { values = buildArguments(args); } catch (reason) { warn((reason as Error).message); return; }
    const image = withTag(tag);
    if (await job.run(chosen.engine, async (id, receive) => {
      await runtimeClient(chosen.engine).buildImage(chosen.server, { folder: folder.id, file, tag: image, target: stage.trim(), args: values, fresh }, id, receive);
      return "Built " + image + " on " + chosen.label + ".";
    })) built();
  }
  function leave() { job.clear(); warn(""); close(); }
  const shown = job.busy || job.lines.length > 0;
  return <dialog ref={sheet} className="sheet" data-wide={shown} aria-label="Build image" onCancel={event => { event.preventDefault(); if (!job.busy) leave(); }}>
    {open && <form onSubmit={event => { event.preventDefault(); void build(); }}>
      <div className="sheet-body">
        <h2>Build image</h2>
        <p>Creates an image from the Dockerfile of your project.</p>
        {job.done && <div className="banner banner-mint" role="status"><Icon name="check" size={16}/>{job.done} Find it in the Images list.</div>}
        <Problem text={problem || job.error}/>
        {!shown && <div className="sheet-fields">
          <div className="field">Project folder<div className="sheet-pick"><button type="button" className="btn" onClick={() => void browse()}><Icon name="folder" size={14}/>{folder ? "Change" : "Choose folder"}</button>
            {folder && <code title={folder.name}><bdi>{folder.name}</bdi></code>}</div></div>
          {folder && <>
            {folder.files.length > 1 ? <label className="field">Dockerfile<Select aria-label="Dockerfile" value={file} onChange={e => choose(e.target.value)}>
              {folder.files.map(name => <option key={name}>{name}</option>)}</Select></label> : <Facts items={[["Dockerfile", file]]}/>}
            <label className="field">Image name and tag<input className="mono" required maxLength={512} spellCheck={false} value={tag} onChange={e => name(e.target.value)}/>
              <small>To push it later, start with your registry, such as ghcr.io/yourname/app:1.0.</small></label>
            <Destination target={chosen}/>
            <details className="fold"><summary>More options<Icon name="chevron" size={14}/></summary><div className="sheet-fields">
              <label className="field">Build arguments<textarea rows={3} value={args} placeholder="VERSION=1.0" spellCheck={false} onChange={e => setArgs(e.target.value)}/>
                <small>One NAME=value on each line. Do not enter passwords, because they can stay in the image.</small></label>
              <label className="field">Stop at stage<input className="mono" maxLength={128} value={stage} placeholder="Last stage" onChange={e => setStage(e.target.value)}/></label>
              <label className="sheet-check"><input type="checkbox" className="sl-check" checked={fresh} onChange={e => setFresh(e.target.checked)}/>Build every step again, without the cache</label>
            </div></details></>}
        </div>}
        {!local.length && <div className="banner banner-amber"><Icon name="info" size={16}/>Start an engine on this computer first.</div>}
        {shown && <JobLog lines={job.lines} label="Build output"/>}
      </div>
      <div className="sheet-actions">
        {job.busy ? <button type="button" className="btn" onClick={job.cancel}>Cancel build</button> : <>
          {shown && <button type="button" className="btn" onClick={job.clear}>{job.done ? "Build another" : "Change settings"}</button>}
          <button type="button" className="btn" onClick={leave}>{job.done ? "Done" : "Cancel"}</button>
          {!job.done && <button className="btn primary" disabled={!folder || !chosen || !tag.trim()}>{shown ? "Build again" : "Build"}</button>}</>}
        {job.busy && <button className="btn primary" disabled>Building…</button>}
      </div>
    </form>}
  </dialog>;
}

export function PushImage({ row, source, close, registries }: { row?: ResourceRow; source?: Runtime; close: () => void; registries: () => void }) {
  const job = useTransfer();
  const sheet = useSheet(!!row);
  const image = row?.target?.kind === "delete_image" ? row.target : undefined;
  function leave() { job.clear(); close(); }
  return <dialog ref={sheet} className="sheet" aria-label="Push image" onCancel={event => { event.preventDefault(); if (!job.busy) leave(); }}>
    {row && <>
      <div className="sheet-body">
        <h2>Push image</h2>
        <p>Uploads {row.title} from {row.runtime} to its registry.</p>
        {job.done && <div className="banner banner-mint" role="status"><Icon name="check" size={16}/>{job.done}</div>}
        <Problem text={job.error}/>
        {!job.busy && !job.done && <p>The part before the first / is the registry. To push somewhere else, use Add tag first.</p>}
        {(job.busy || job.lines.length > 0) && <JobLog lines={job.lines} label="Upload output"/>}
      </div>
      <div className="sheet-actions">
        {!job.busy && !job.done && <button className="btn" onClick={() => { leave(); registries(); }}>Registries</button>}
        <div className="spacer"/>
        <button className="btn" onClick={job.busy ? job.cancel : leave}>{job.busy ? "Cancel upload" : job.done ? "Done" : "Cancel"}</button>
        {!job.done && <button className="btn primary" disabled={job.busy || !source || !image?.tag} onClick={() => {
          if (source && image?.tag) void job.run(source.engine, async (id, receive) => {
            await runtimeClient(source.engine).pushImage(source.server, image.id, image.tag!, id, receive);
            return "Pushed " + image.tag + ".";
          });
        }}>{job.busy ? "Pushing…" : "Push"}</button>}
      </div>
    </>}
  </dialog>;
}

/** Saves the image of `row` to a file, or loads a file when there is no row. */
export function ImageFile({ row, source, open, close, loaded }: { row?: ResourceRow; source?: Runtime; open: boolean; close: () => void; loaded: () => void }) {
  const job = useTransfer();
  const sheet = useSheet(open);
  const image = row?.target?.kind === "delete_image" ? row.target : undefined;
  const title = row ? "Save image to a file" : "Load image from a file";
  function leave() { job.clear(); close(); }
  return <dialog ref={sheet} className="sheet" aria-label={title} onCancel={event => { event.preventDefault(); if (!job.busy) leave(); }}>
    {open && <>
      <div className="sheet-body">
        <h2>{title}</h2>
        <p>{row ? "Makes a .tar copy of " + row.title + ". You can load it on another computer without a registry." : "Adds the images of a .tar file made by StackLab or docker save."}</p>
        {!row && <Destination target={source}/>}
        {job.busy && <div className="banner banner-amber" role="status"><Icon name="refresh" size={16} className="animate-spin"/>{job.moved ? (row ? "Saved " : "Read ") + size(job.moved) : "Waiting for your choice…"}</div>}
        {job.done && <div className="banner banner-mint" role="status"><Icon name="check" size={16}/>{job.done}.</div>}
        <Problem text={job.error}/>
      </div>
      <div className="sheet-actions">
        <button className="btn" onClick={job.busy ? job.cancel : leave}>{job.done ? "Done" : "Cancel"}</button>
        {!job.done && <button className="btn primary" disabled={job.busy || !source || !!row && !image} onClick={() => {
          if (source) void job.run(source.engine, id => runtimeClient(source.engine).imageFile(source.server, image ?? null, id)).then(ok => { if (ok && !row) loaded(); });
        }}>{job.busy ? "Working…" : row ? "Choose where to save…" : "Choose file…"}</button>}
      </div>
    </>}
  </dialog>;
}

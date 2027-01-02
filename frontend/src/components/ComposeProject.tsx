import { ProjectBackups } from "./ProjectBackups";
import { useEffect, useRef, useState, type RefObject } from "react";
import { isRemote, type Runtime } from "../domain/runtimes";
import { Destination } from "./Destination";
import { projectActions, type ComposeOperation, type Project, type Preview, type Instance } from "../domain/compose";
import { homeRuntime, runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import type { useInventory } from "../state/useInventory";
import { Select } from "./Select";
import { Icon } from "./Icon";
import "./ComposeProject.css";

const identity = (s:Runtime) => JSON.stringify([s.engine,s.server,s.connection?.generation]);
type Props = { state:ReturnType<typeof useInventory>;
  /** Set to open the dialog from a menu elsewhere. The own button is left out then. */
  opener?:RefObject<(()=>void)|null> };

export function ServicePreview({preview,logs,disabled}:{preview:Preview;logs?:(row:Instance)=>void;disabled:boolean}) {
  return <>
    {preview.volumeWarning && <p>{preview.volumeWarning}</p>}
    {preview.blocked && <p role="alert" className="banner banner-amber">Preview only. {preview.blocked}</p>}
    {preview.notice && <p>{preview.notice}</p>}
    {preview.conflict && <p role="alert" className="banner banner-amber">{preview.conflict}</p>}
    <div className="compose-list">
      {preview.services.map(s=><section key={s.name}>
        <div className="compose-line"><Icon name="cube" size={17}/><strong>{s.name}</strong>
          <code>{s.image}</code></div>
        <dl>
          {([["Build",s.build?[s.build]:[]],["Profiles",s.profiles??[]],["Depends on",s.dependencies],["Ports",s.ports],["Volumes",s.mounts],["Networks",s.networks]] as const)
            .map(([label,values])=>values.length>0 && <div key={label}><dt>{label}</dt><dd>{values.join(" · ")}</dd></div>)}
        </dl>
        {s.instances.length===0 && <small>No containers</small>}
        {s.instances.map(row=><div className="compose-line" key={row.id}>
          <small data-running={row.state==="running"}>{row.state}</small><code>{row.name}</code>
          {logs && <button className="btn small ghost" disabled={disabled} onClick={()=>logs(row)}>Logs</button>}
        </div>)}
      </section>)}
    </div>
  </>;
}

export function ComposeProject({state,opener}:Props) {
  const choices=state.sources.filter(s=>s.connection?.generation && !isRemote(s));
  const main=homeRuntime(choices);
  // Starting a project on another engine would duplicate its containers, so ask only when one already runs elsewhere.
  const owners=choices.filter(s=>s===main || state.rows.some(r=>r.compose_project && r.runtime?.engine===s.engine && r.runtime.server===s.server));
  const dialog=useRef<HTMLDialogElement>(null);
  const [selected,select]=useState<string>();
  const [project,setProject]=useState<Project>();
  const [backups,showBackups]=useState(false);
  const [pending,wait]=useState("");
  const [error,fail]=useState("");
  const [editor,edit]=useState<{original:string;draft:string}>();
  const [validated,validate]=useState<Preview>();
  const [discard,ask]=useState(false);
  const [log,setLog]=useState<{name:string;lines:string[]}>();
  const source=choices.find(s=>identity(s)===selected);
  const preview=project?.preview;
  const actions=preview && projectActions(preview);
  const disabled=!!pending || !source;
  const dirty=editor && editor.draft!==editor.original;

  function reset(){
    edit(undefined);validate(undefined);ask(false);setLog(undefined);fail("");
  }
  function back(){
    if(pending)return;
    if(backups){showBackups(false);return;}
    if(dirty && !discard){ask(true);return;}
    if(!editor && !log){dialog.current?.close();setProject(undefined);select(undefined);}
    reset();
  }
  async function run(op:ComposeOperation,profiles=project?.selected){
    if(!source?.connection?.generation || pending)return;
    wait(op);fail("");ask(false);
    const change=["build","up","stop","restart","down"].includes(op);
    try{
      const result=await runtimeClient(source.engine).composeWorkspace(source.server,
        source.connection.generation,op,op==="open"?undefined:project?.token,
        op==="save"||op==="validate"?editor?.draft:undefined,profiles);
      if("yaml" in result){
        const original=result.yaml.replaceAll("\r\n","\n");
        edit({original,draft:original});
      }else if("token" in result){
        setProject(result);reset();
      }else validate(result.preview);
    }catch(e){
      const problem=commandError(e);
      if(problem.code!=="cancelled")fail(problem.message);
    }finally{
      if(change)await state.refresh();
      wait("");
    }
  }
  async function logs(row:Instance){
    if(!source || pending)return;
    wait("logs");fail("");
    try{setLog({name:row.name,lines:await runtimeClient(source.engine).recentLogs(row.id)});}
    catch(e){fail(commandError(e).message);}
    finally{wait("");}
  }
  function start(){select(main?identity(main):"");dialog.current?.showModal();}
  useEffect(()=>{if(opener)opener.current=start;});
  return <>
    {!opener && <button className="btn" disabled={state.busy || !choices.length}
      title={choices.length?"Manage a Docker Compose project":"Connect a local engine to use Compose"}
      onClick={start}>Compose projects</button>}
    <dialog className="sheet compose-dialog" ref={dialog} aria-labelledby="compose-title"
      onCancel={e=>{e.preventDefault();back();}}>
      {selected!==undefined && <>
      <header><div><h2 id="compose-title">{backups?"Project backups":log?log.name+" logs":editor?"Edit Compose YAML":preview?.name ?? "Docker Compose"}</h2>
        {project && <small>{source?.label} · {project.file}{project.dotenv?" · .env detected":""}</small>}</div>
        <button className="icon-btn" aria-label="Close Compose view" disabled={!!pending} onClick={back}><Icon name="close" size={16}/></button>
      </header>
      <div className="sheet-body">
        {backups ? source && <ProjectBackups source={source} project={project} busy={!!pending} wait={wait} refresh={state.refresh}/> : !project ? <>
          <p>Open a trusted compose.yaml or docker-compose.yml file to inspect services, dependencies, volumes and ports before running anything.</p>
          {owners.length>1 ? <label>Where this project’s containers are<Select aria-label="Compose engine" value={selected} disabled={!!pending} onChange={e=>select(e.target.value)}>
            {owners.map(s=><option key={identity(s)} value={identity(s)}>{s===main?"New project, or in "+s.label:s.label}</option>)}
          </Select></label> : <Destination target={source}/>}
          <p>Requires Docker Compose. Configuration resolution can read .env and other referenced files.</p>
        </> : log ? <pre className="compose-logs">{log.lines.join("\n")||"No recent logs."}</pre> :
          editor ? <>
            <p>Edit the source directly. Keep secrets private. Saving checks the YAML and leaves existing containers unchanged.</p>
            <textarea aria-label="Compose YAML" spellCheck={false} value={editor.draft} disabled={!!pending}
              onChange={e=>{edit({...editor,draft:e.target.value});validate(undefined);ask(false);fail("");}}/>
            {validated && <><p role="status">Valid configuration · {validated.services.length} {validated.services.length===1?"service":"services"}</p>
              <ServicePreview disabled preview={validated}/></>}
          </> : <>
            <div className="compose-line"><strong>{preview ? preview.services.length+(preview.services.length===1?" service":" services"):"Configuration"}</strong>
              <button className="btn small" disabled={disabled} onClick={()=>void run("refresh")}>Refresh</button>
              <button className="btn small" disabled={disabled} onClick={()=>void run("edit")}>Edit YAML</button>
            </div>
            {!!project.available?.length && <div className="compose-line" role="group" aria-label="Compose profiles">
              <strong>Profiles</strong>
              {project.available.map(name=>{
                const active=project.selected.includes(name);
                return <label key={name}><input type="checkbox" disabled={disabled} checked={active}
                  onChange={()=>void run("refresh",active?project.selected.filter(p=>p!==name):[...project.selected,name])}/>{name}</label>;
              })}
            </div>}
            {project.error && <p role="alert" className="banner banner-danger">{project.error}</p>}
            {preview && <ServicePreview preview={preview} logs={logs} disabled={disabled}/>}
            {preview?.services.some(s=>s.build) && <p>Build runs trusted Dockerfiles and can replace local image tags. Review context files and .dockerignore first.</p>}
            {preview && !preview.blocked && <p>Start uses local images without recreating containers. Stop keeps them. Down removes containers and project networks but retains named volumes.</p>}
          </>}
      </div>
      {!backups && project?.message && !editor && !log && !error && <div className="compose-status" role="status">{project.message}</div>}
      {pending && <div className="compose-status" role="status">Waiting for {pending==="open"?"file selection":backups?"project backup operation":"Docker Compose"}…</div>}
      {(error || (!source && project)) && <div role="alert" className="banner banner-danger">{error||"Engine changed. Reopen the project."}</div>}
      <footer className="sheet-actions">
        {discard ? <><strong>Discard unsaved edits?</strong><button className="btn" onClick={()=>ask(false)}>Keep editing</button>
          <button className="btn danger" onClick={back}>Discard</button></> : <>
          <button className="btn" disabled={!!pending} onClick={back}>{backups||editor||log?"Back":"Close"}</button>
          {!backups && !editor && !log && <button className="btn" disabled={disabled} onClick={()=>{fail("");showBackups(true);}}>Backups…</button>}
          {backups ? null : !project ? <button className="btn primary" disabled={disabled} onClick={()=>void run("open")}>Open YAML…</button> :
            editor ? <>
              <button className="btn" disabled={disabled||!editor.draft} onClick={()=>void run("validate")}>Validate</button>
              <button className="btn primary" disabled={disabled||!dirty||!editor.draft} onClick={()=>void run("save")}>Save YAML…</button>
            </> : !log && actions && <>
              <button className="btn danger" disabled={disabled||!actions.down} onClick={()=>void run("down")}>Down…</button>
              <button className="btn" disabled={disabled||!actions.stop} onClick={()=>void run("stop")}>Stop</button>
              <button className="btn" disabled={disabled||!actions.restart} onClick={()=>void run("restart")}>Restart</button>
              {preview?.services.some(s=>s.build) && <button className="btn" disabled={disabled||!!preview.blocked} onClick={()=>void run("build")}>Build…</button>}
              <button className="btn primary" disabled={disabled||!actions.up} onClick={()=>void run("up")}>Start</button>
            </>}
        </>}
      </footer>
      </>}
    </dialog>
  </>;
}

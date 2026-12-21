import { recordBackup } from "../state/backupHistory";
import { useEffect, useState } from "react";
import type { BackupRequest, BackupStatus, Project } from "../domain/compose";
import type { Runtime } from "../domain/runtimes";
import { runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import { Select } from "./Select";

type Props = {
  source: Runtime; project?: Project; busy: boolean;
  wait: (value:string)=>void; refresh:()=>Promise<unknown>;
};

export function ProjectBackups({source,project,busy,wait,refresh}:Props) {
  const [status,setStatus]=useState<BackupStatus>();
  const [error,fail]=useState("");
  const [password,setPassword]=useState("");
  const [repeat,confirm]=useState("");
  const [hours,interval]=useState(0);
  const [keep,retain]=useState(7);
  const [file,choose]=useState("");
  const generation=source.connection?.generation;
  const canSave=project?.preview && !project.preview.blocked;
  const ready=Array.from(password).length>=12 && password===repeat;
  async function run(request:BackupRequest){
    if(busy || !generation)return;
    wait(request.operation);fail("");
    try {
      const result=await runtimeClient(source.engine).projectArchive(source.server,generation,request);
      if(["save","schedule","restore"].includes(request.operation))
        recordBackup("Project", request.operation==="restore", source.label);
      setStatus(result);
      if(request.operation==="save" || request.operation==="schedule")choose(result.history[0]?.file??"");
      else if(!result.history.some(item=>item.file===file))choose("");
      if("password" in request){setPassword("");confirm("");}
    }catch(e){
      const problem=commandError(e);
      if(problem.code!=="cancelled")fail(problem.message);
    }finally{
      wait("");
      if(request.operation==="restore")await refresh();
    }
  }
  useEffect(()=>{void run({operation:"status"});},[]);
  return <div className="project-backups">
    <p>Use a password to protect project files, resolved environment values and named volumes. Keep it safe. Lost passwords cannot be recovered.</p>
    <label>Archive password<input type="password" autoComplete="off" disabled={busy} value={password}
      onChange={e=>setPassword(e.target.value)} /></label>
    {canSave && project && <section>
      <h3>Back up {project.preview?.name}</h3>
      <p>Stop all services first. Bind mounts are unsupported. Use at least 12 characters.</p>
      <label>Confirm password<input type="password" autoComplete="new-password" disabled={busy} value={repeat} onChange={e=>confirm(e.target.value)}/></label>
      {repeat && repeat!==password && <small>Passwords do not match.</small>}
      <div className="compose-line">
        <label>Frequency<Select value={String(hours)} disabled={busy} onChange={e=>interval(Number(e.target.value))}>
          <option value={0}>Once</option><option value={1}>Hourly</option><option value={24}>Daily</option><option value={168}>Weekly</option>
        </Select></label>
        {hours>0 && <label>Copies to keep<input type="number" min={1} max={30} value={keep} disabled={busy} onChange={e=>retain(Number(e.target.value))}/></label>}
        <button className="btn primary" disabled={busy||!ready||(hours>0 && !(Number.isInteger(keep)&&keep>=1&&keep<=30))}
          onClick={()=>void run({operation:hours?"schedule":"save",token:project.token,profiles:project.selected,password,hours,keep:hours?keep:1})}>{hours?"Back up and schedule…":"Back up now…"}</button>
      </div>
      {hours>0 && <small>Runs while StackLab is open. Skips running projects. Retention applies only to this schedule.</small>}
    </section>}
    <section>
      <div className="compose-line"><strong>Backup history</strong><button className="btn small" disabled={busy} onClick={()=>void run({operation:"status"})}>Refresh</button></div>
      {status?.schedule && <div className="compose-line"><small>{status.schedule}</small>
        <button className="btn small" disabled={busy} onClick={()=>void run({operation:"cancel"})}>Stop schedule…</button></div>}
      <label>Archive<Select value={file} disabled={busy} onChange={e=>choose(e.target.value)}>
        <option value="">Import a .slproject file…</option>
        {status?.history.map(item=><option key={item.file} value={item.file}>{new Date(item.time*1000).toLocaleString()} · {(item.size/1048576).toFixed(2)} MiB · {item.file.slice(0,8)}</option>)}
      </Select></label>
      <small>Enter the archive password above. Verify to identify the project. Restore creates a stopped copy in a new folder.</small>
      <div className="compose-line">
        <button className="btn" disabled={busy||!password} onClick={()=>void run({operation:"verify",file,password})}>Verify</button>
        <button className="btn" disabled={busy||!password} onClick={()=>void run({operation:"restore",file,password})}>Restore copy…</button>
        {file && <button className="btn" disabled={busy} onClick={()=>void run({operation:"export",file})}>Export…</button>}
      </div>
    </section>
    {error ? <p role="alert" className="banner banner-danger">{error}</p> : status?.message && <p role="status">{status.message}</p>}
  </div>;
}

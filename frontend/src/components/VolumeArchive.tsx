import { recordBackup, recordVolumeBackup } from "../state/backupHistory";
import { useEffect, useState, type RefObject } from "react";
import { often, passwordProblem, scheduleOf } from "../domain/schedules";
import { changeSchedules, useSchedules } from "../state/volumeSchedules";
import { Select } from "./Select";
import { helperImage, needsHelper, volumeBackupBlock, type ResourceRow } from "../domain/resources";
import { isRemote, type Runtime } from "../domain/runtimes";
import type { Session } from "../state/session";
import { runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import { ConfirmDialog } from "./ConfirmDialog";

export function VolumeArchive({header,active,busy,opener}:{header:Session;active?:ResourceRow;busy:boolean;
  /** Set to open the dialog from a row elsewhere. The own button is left out then. */
  opener?:RefObject<((row:ResourceRow)=>void)|null>}) {
  const sources=header.sources?.filter(s=>s.connection?.generation) ?? [];
  const [mode,show]=useState(false);
  const [row,setRow]=useState<ResourceRow>();
  const [runtime,choose]=useState<Runtime>();
  const name=row?.title ?? "";
  const [job,start]=useState("");
  const [stage,progress]=useState("");
  const [error,fail]=useState("");
  const [result,done]=useState("");
  const [password,setPassword]=useState("");
  const [repeat,confirm]=useState("");
  const [hours,interval]=useState(0);
  const [keep,retain]=useState(7);
  const schedule=scheduleOf(useSchedules().list,row);
  const weak=passwordProblem(password,repeat);
  const keeps=Number.isInteger(keep)&&keep>=1&&keep<=30;
  const block=row && volumeBackupBlock(row,true);
  const running=row?.services.filter(s=>s.state==="running") ?? [];
  const missing=needsHelper(sources.find(s=>s.engine===runtime?.engine && s.server===runtime?.server));
  const valid=runtime && sources.some(s=>s.engine===runtime.engine && s.server===runtime.server &&
    s.connection?.generation===runtime.connection?.generation);
  function open(source:ResourceRow){
    setRow(source);
    choose(sources.find(s=>s.server===source.server && s.label===source.runtime));
    fail("");done("");setPassword("");confirm("");interval(0);retain(7);show(true);
  }
  async function submit(){
    const volume=row?.target?.kind==="delete_volume"?row.target:undefined;
    if(!volume || !runtime?.connection?.generation || !valid || block || weak || !keeps || job)return;
    const id=crypto.randomUUID();
    const client=runtimeClient(runtime.engine);
    start(id);fail("");progress(missing?"Downloading alpine:3.21…":hours?"Choose a folder…":running.length?"Stopping containers…":"Choose a file…");
    let stopped:typeof running=[],problem="";
    const stages=["Choose a file and confirm…","Reading the archive…","Checking paths and checksum…",
      "Copying files from the read-only volume…"];
    let transferStart=0, timer=0;
    const watch=()=>window.setInterval(()=>void client.volumeControl(id,false).then(([n,bytes,total])=>{
      if(n!==3 || !bytes){progress(stages[n]);return;}
      transferStart ||= performance.now();
      const elapsed=(performance.now()-transferStart)/1000;
      const mb=bytes/1048576;
      const speed=elapsed>1 ? " · "+(mb/elapsed).toFixed(1)+" MiB/s" : "";
      const percent=total ? " · "+Math.floor(100*bytes/total)+"%" : "";
      progress(stages[n]+" "+mb.toFixed(1)+" MiB"+percent+speed);
    }).catch(()=>{}),500);
    try{
      if(missing)await client.resourceAction(runtime.server,{kind:"pull_image",reference:helperImage});
      if(hours && runtime.engine!=="remote"){
        // The desktop stops and starts the containers itself, as it does for every later backup.
        progress("Choose a folder…");
        timer=watch();
        await changeSchedules({kind:"add",engine:runtime.engine,server:runtime.server,name,created:volume.created,hours,keep,password:password||null,job:id});
        recordBackup("Volume", false, runtime.label+" · "+name);
        done("The first backup is saved. The next ones run by themselves while StackLab is open.");
        return;
      }
      if(running.length){
        progress("Stopping containers…");
        const failures=await client.changeMany(running,"stop");
        stopped=running.filter((_,i)=>failures[i]===null);
        const failed=running.filter((_,i)=>failures[i]!==null);
        if(failed.length)throw Error("Could not stop "+failed.map(s=>s.name).join(", ")+". No backup was made.");
      }
      progress("Choose a file…");
      timer=watch();
      done(await client.volumeArchive(runtime.server,runtime.connection.generation,name,volume.created,password||null,id));
      recordBackup("Volume", false, runtime.label+" · "+name);
      recordVolumeBackup(runtime.server,volume);
    }catch(e){
      const failure=commandError(e);
      if(failure.code==="cancelled")problem="cancelled";
      else problem=failure.message;
    }finally{
      clearInterval(timer);
      const left:string[]=[];
      if(stopped.length)progress("Starting containers again…");
      // Also after a failed or cancelled backup, so nothing stays stopped by surprise.
      for(const service of stopped)await client.change(service,"start").catch(()=>{left.push(service.name);});
      const notStarted=left.length?"Could not start "+left.join(", ")+" again. Start it in Containers.":"";
      if(problem==="cancelled"&&!notStarted)show(false);
      else if(problem||notStarted)fail([problem==="cancelled"?"":problem,notStarted].filter(Boolean).join(" "));
      start("");header.onRefresh();
    }
  }
  function close(){show(false);setPassword("");confirm("");done("");}
  useEffect(()=>{if(opener)opener.current=open;});
  return <>
    {!opener && <button className="btn" disabled={busy || !active} title={active ? undefined : "Select a volume to back up"} onClick={()=>active && open(active)}>Back up</button>}
    <ConfirmDialog open={mode} title={result?"Backup saved":"Back up "+name}
      description={result || "Save the files of this volume on this computer. Container backups do not include them."}
      confirm={result?"Done":hours?"Back up and schedule…":running.length?"Stop and back up…":"Save backup…"}
      blocked={!result && (!valid || !!block || !!weak || !keeps)}
      pending={job?"Working…":undefined} waiting={job?stage:undefined}
      error={error || (!result && (block || (runtime && !valid?"Engine changed. Refresh and try again.":""))) || undefined}
      onClose={close} onConfirm={result?close:()=>void submit()}>
      {!result && <>
        {row && <p>{row.runtime}<br/>Used by · {row.usage==="unknown"?"Unknown":
          row.services.map(s=>s.name+" ("+s.state+")").join(", ") || "None"}</p>}
        {runtime && isRemote(runtime) && <p>Remote Docker · {runtime.server}. Archives stay on this computer. Volume data travels over SSH.</p>}
        {row && runtime && !isRemote(runtime) && (schedule ? <p>{often[schedule.hours]} schedule is on. This saves one extra copy.</p> :
          <div className="backup-options">
            <label>How often<Select value={String(hours)} disabled={!!job} onChange={e=>interval(Number(e.target.value))}>
              <option value={0}>Once</option>{Object.entries(often).map(([value,text])=><option key={value} value={value}>{text}</option>)}
            </Select></label>
            {hours>0 && <label>Copies to keep<input type="number" min={1} max={30} value={keep||""} disabled={!!job} onChange={e=>retain(Number(e.target.value))}/></label>}
          </div>)}
        <div className="backup-options">
          <label>Password (optional)<input type="password" autoComplete="new-password" maxLength={1024} disabled={!!job} value={password} onChange={e=>setPassword(e.target.value)}/></label>
          <label>Repeat password<input type="password" autoComplete="new-password" maxLength={1024} disabled={!!job} value={repeat} onChange={e=>confirm(e.target.value)}/></label>
        </div>
        <p>{weak || (password?"StackLab does not save this password. Without it, nobody can open the backup.":"Without a password, anyone who gets the file can read it.")}</p>
        {hours>0 && <p>Backups run while StackLab is open. A missed one runs the next time you open it.</p>}
        {!!running.length && <p>StackLab stops {running.map(s=>s.name).join(", ")} first, and starts {running.length===1?"it":"them"} again after {hours?"each":"the"} backup. Keep StackLab open until it finishes.</p>}
        {missing && <p>StackLab first downloads the small image alpine:3.21, which reads and writes volumes.</p>}
        <p>Volumes that contain links or special files cannot be backed up.</p>
        {job && runtime && <button className="btn" onClick={()=>void runtimeClient(runtime.engine).volumeControl(job,true)
          .catch(e=>fail(commandError(e).message))}>Cancel transfer</button>}
      </>}
    </ConfirmDialog>
  </>;
}

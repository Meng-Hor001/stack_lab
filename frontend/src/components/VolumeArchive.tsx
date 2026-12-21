import { recordBackup } from "../state/backupHistory";
import { useState } from "react";
import { volumeBackupBlock, type ResourceRow } from "../domain/resources";
import { isRemote, type Runtime } from "../domain/runtimes";
import type { Session } from "../state/session";
import { runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import { ConfirmDialog } from "./ConfirmDialog";
import { Select } from "./Select";

export function VolumeArchive({header,active,busy}:{header:Session;active?:ResourceRow;busy:boolean}) {
  const sources=header.sources?.filter(s=>s.connection?.generation) ?? [];
  const [mode,show]=useState<"save"|"load">();
  const [row,setRow]=useState<ResourceRow>();
  const [runtime,choose]=useState<Runtime>();
  const [name,edit]=useState("");
  const [job,start]=useState("");
  const [stage,progress]=useState("");
  const [error,fail]=useState("");
  const [result,done]=useState("");
  const block=row && volumeBackupBlock(row);
  const valid=runtime && sources.some(s=>s.engine===runtime.engine && s.server===runtime.server &&
    s.connection?.generation===runtime.connection?.generation);
  function open(source?:ResourceRow){
    setRow(source);
    choose(source?sources.find(s=>s.server===source.server && s.label===source.runtime):sources.length===1?sources[0]:undefined);
    edit(source?.title ?? "");fail("");done("");show(source?"save":"load");
  }
  async function submit(){
    if(!runtime?.connection?.generation || !valid || block || job)return;
    const id=crypto.randomUUID();
    const client=runtimeClient(runtime.engine);
    start(id);fail("");progress("Choose a file…");
    const stages=["Choose a file and confirm…","Reading the archive…","Checking paths and checksum…",
      row?"Copying files from the read-only volume…":"Restoring files…","Review the recovery summary…"];
    let transferStart=0;
    const timer=setInterval(()=>void client.volumeControl(id,false).then(([n,bytes,total])=>{
      if(n!==3 || !bytes){progress(stages[n]);return;}
      transferStart ||= performance.now();
      const elapsed=(performance.now()-transferStart)/1000;
      const mb=bytes/1048576;
      const speed=elapsed>1 ? " · "+(mb/elapsed).toFixed(1)+" MiB/s" : "";
      const percent=total ? " · "+Math.floor(100*bytes/total)+"%" : "";
      progress(stages[n]+" "+mb.toFixed(1)+" MiB"+percent+speed);
    }).catch(()=>{}),500);
    try{
      done(await client.volumeArchive(runtime.server,runtime.connection.generation,name,
        row?.target?.kind==="delete_volume"?row.target.created:null,id));
      recordBackup("Volume", !row, runtime.label+" · "+name);
    }catch(e){
      const problem=commandError(e);
      if(problem.code==="cancelled")show(undefined);
      else fail(problem.message);
    }finally{
      clearInterval(timer);start("");header.onRefresh();
    }
  }
  function close(){show(undefined);done("");}
  return <>
    <button className="btn" disabled={busy || !active} title={active ? undefined : "Select a volume to back up"} onClick={()=>open(active)}>Back up</button>
    <button className="btn" disabled={busy || !sources.length} onClick={()=>open()}>Restore</button>
    <ConfirmDialog open={!!mode} title={result?"Volume archive":row?"Back up "+row.title:"Restore volume"}
      description={result || (row?"Save a separate unencrypted .slvolume archive. Container backups exclude mounted files.":
        "Choose a trusted .slvolume archive. Review its contents summary before creating a new volume.")}
      confirm={result?"Done":row?"Save backup…":"Choose archive…"}
      blocked={!result && (!valid || !!block || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,127}$/.test(name))}
      pending={job?"Working…":undefined} waiting={job?stage:undefined}
      error={error || (!result && (block || (runtime && !valid?"Runtime changed. Refresh and try again.":""))) || undefined}
      onClose={close} onConfirm={result?close:()=>void submit()}>
      {!result && <>
        {row?<p>{row.runtime} · {row.cells[1]}<br/>Attached containers · {row.usage==="unknown"?"Unknown":
          row.services.map(s=>s.name+" ("+s.state+")").join(", ") || "None"}</p>:<>
          <label>Destination runtime<Select disabled={!!job} value={runtime?.engine ?? ""}
            onChange={e=>choose(sources.find(s=>s.engine===e.target.value))}>
            <option value="">Choose runtime</option>
            {sources.map(s=><option key={s.engine} value={s.engine}>{s.label}</option>)}
          </Select></label>
          <label>New volume name<input disabled={!!job} maxLength={128} placeholder="orders-copy" value={name} onChange={e=>edit(e.target.value)}/></label>
        </>}
        {runtime && isRemote(runtime) && <p>Remote Docker · {runtime.server}. Archives stay on this computer. Volume data travels over SSH.</p>}
        <p>Requires alpine:3.21 on the selected engine. Keep workloads stopped. Only regular files and directories are supported.</p>
        {job && runtime && <button className="btn" onClick={()=>void runtimeClient(runtime.engine).volumeControl(job,true)
          .catch(e=>fail(commandError(e).message))}>Cancel transfer</button>}
      </>}
    </ConfirmDialog>
  </>;
}

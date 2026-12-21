import { recordBackup } from "../state/backupHistory";
import {useState} from "react";
import type {Container} from "../domain/containers";
import { isRemote, type Runtime } from "../domain/runtimes";
import {runtimeClient} from "../inventory";
import {commandError} from "../ipc/errors";
import type {useInventory} from "../state/useInventory";
import {ConfirmDialog} from "./ConfirmDialog";
import {Select} from "./Select";

export function ContainerArchive({state,backup,close,volumes}:{volumes:()=>void; state:ReturnType<typeof useInventory>; backup?:Container;close:()=>void}) {
  const [selected,select]=useState<Runtime>();
  const [choosing,open]=useState(false);
  const [name,edit]=useState("");
  const [busy,wait]=useState(false);
  const [error,fail]=useState("");
  const source=backup?.runtime ?? selected;
  const available=state.sources.filter(s=>s.connection?.generation && !isRemote(s));
  const valid=source && available.some(s=>s.engine===source.engine && s.server===source.server &&
    s.connection?.generation===source.connection?.generation);
  function dismiss(){
    open(false);close();fail("");edit("");select(undefined);
  }
  async function submit(){
    if(!valid || !source?.connection?.generation || busy)return;
    wait(true);state.lock(true);fail("");state.fail("");state.tell("");
    try{
      const message=await runtimeClient(source.engine).archive(source.server,source.connection.generation,backup?.id ?? null,backup?.name ?? name);
      recordBackup("Container", !backup, source.label+" · "+(backup?.name ?? name));
      dismiss();
      if(!backup){state.filter("");state.search("");}
      state.tell(message);
    }catch(e){
      const problem=commandError(e);
      if(problem.code==="cancelled")dismiss();
      else fail(problem.message);
    }finally{
      await state.refresh();
      wait(false);state.lock(false);
    }
  }
  return <>
    <button className="btn" disabled={state.busy || state.stale || !available.length}
      onClick={()=>{open(true);select(available.length===1?available[0]:undefined);}}>Restore</button>
    <ConfirmDialog open={!!backup || choosing} title={backup?"Back up "+backup.name:"Restore container"}
      description={backup?"Save the stopped container’s filesystem and image configuration to a new .slbackup file. The archive is unencrypted and may contain secrets.":
        "Choose a trusted .slbackup file. StackLab verifies the checksum, loads the image and creates a new stopped container with networking disabled."}
      confirm={backup?"Save backup…":"Choose backup…"} blocked={!valid || (!backup && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,127}$/.test(name))}
      pending={busy?"Working…":undefined} error={error} onClose={dismiss} onConfirm={()=>void submit()}>
      {backup ? <p>{source?.label} · {backup.id.slice(0,12)}</p> : <>
        <label>Destination runtime<Select aria-label="Restore runtime" disabled={busy} value={selected?.engine ?? ""}
          onChange={e=>select(available.find(s=>s.engine===e.target.value))}>
          <option value="">Choose runtime</option>
          {available.map(s=><option key={s.engine} value={s.engine}>{s.label} · {s.connection?.socket}</option>)}
        </Select></label>
        <label>New container name<input disabled={busy} value={name} maxLength={128} placeholder="orders-restored" onChange={e=>edit(e.target.value)}/></label>
      </>}
      <p>Volumes, bind mounts, port mappings, networks and host settings are excluded. Back up database data separately.</p>
      <button className="btn" disabled={busy} onClick={()=>{dismiss();volumes();}}>Open Volumes</button>
      {source && !valid && <p role="alert">The runtime changed. Close this dialog and refresh.</p>}
    </ConfirmDialog>
  </>;
}

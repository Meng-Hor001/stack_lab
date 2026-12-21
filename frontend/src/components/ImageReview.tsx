import { useRef, useState } from "react";
import { splitTag, type ImageCheck, type ScanReport } from "../domain/imageReview";
import type { Runtime } from "../domain/runtimes";
import type { Session } from "../state/session";
import { runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import "./ImageReview.css";

const levels = ["Critical","High","Medium","Low","Unknown"];
type Props = {
  header:Session; source?:Runtime; id:string; tag:string|null;
  updated:(message:string)=>void;
};

export function ImageReview({header,source,id,tag,updated}:Props) {
  const [check,show]=useState<ImageCheck>();
  const [scan,report]=useState<ScanReport>();
  const [pending,wait]=useState("");
  const [error,fail]=useState("");
  const [level,filter]=useState(-1);
  const dialog=useRef<HTMLDialogElement>(null);
  const generation=source?.connection?.generation;
  const ref=tag?splitTag(tag):undefined;
  const blocked=!!pending || !generation || header.busy;
  const total=scan?.counts.reduce((n,count)=>n+count,0) ?? 0;
  const visible=scan?.findings.filter(f=>level===-1 || f.level===level) ?? [];

  async function run(kind:"scan"|"check"|"pull") {
    if(!source || !generation || blocked)return;
    const client=runtimeClient(source.engine);
    wait({scan:"Exporting and scanning image…",check:"Checking registry digest…",pull:"Waiting for confirmation and pulling…"}[kind]);
    fail("");
    try{
      if(kind==="scan"){
        report(undefined);filter(-1);
        const data=await client.scanImage(source.server,generation,id);
        report(data);
        dialog.current?.showModal();
      }else if(ref && kind==="check"){
        show(undefined);
        show(await client.checkImage(source.server,generation,id,ref));
      }else if(ref && kind==="pull"){
        const reference=ref.host+"/"+ref.repository+":"+ref.tag;
        await client.resourceAction(source.server,{kind:"pull_image",reference});
        show(undefined);
        updated("Pulled "+reference+" on "+source.label+". Recreate containers to use the new image.");
        header.onRefresh();
      }
    }catch(e){
      const problem=commandError(e);
      if(problem.code!=="cancelled")fail(problem.message);
    }finally{wait("");}
  }

  return <section className="image-review">
    <h3>Updates and security</h3>
    <div className="res-actions">
      <button disabled={blocked || !ref} onClick={()=>void run("check")}>Check for updates</button>
      <button disabled={blocked} onClick={()=>void run("scan")}>Scan image</button>
    </div>
    {!ref && <p>Add a registry tag to check for updates.</p>}
    <p>Scanning uses local Trivy and temporary disk space for an image archive.</p>
    {pending && <p role="status">{pending}</p>}
    {error && <p role="alert">{error}</p>}
    {check && <>
      <p role="status">{{current:"Registry digest matches this image.",changed:"The registry tag points to a different digest.",unknown:"No matching local repository digest. Update status unknown."}[check.state]}</p>
      <details><summary>Compare digests</summary>
        {check.local.map(value=><p key={value}>Local · <code>{value}</code></p>)}
        <p>Registry · <code>{check.remote}</code></p>
      </details>
      {check.state!=="current" && <button className="btn small" disabled={blocked} onClick={()=>void run("pull")}>Pull current tag…</button>}
    </>}
    {scan && <button className="btn small" onClick={()=>dialog.current?.showModal()}>View report ({total})</button>}
    <dialog ref={dialog} className="sheet image-findings" aria-label="Image vulnerability report">
      {scan && <>
        <div className="sheet-body">
          <h2>Image vulnerability report</h2>
          <p>{tag ?? "Untagged image"} · {id.replace(/^sha256:/,"").slice(0,12)} · {source?.label}</p>
          <div className="scan-filters">
            <button className="btn small" aria-pressed={level===-1} onClick={()=>filter(-1)}>All {total}</button>
            {levels.map((label,i)=><button className="btn small" key={label} aria-pressed={level===i}
              onClick={()=>filter(i)}>{label} {scan.counts[i]}</button>)}
          </div>
          {total>scan.findings.length && <p>Showing the first {scan.findings.length} findings by severity. Counts include all findings.</p>}
          {!total && <p>Trivy reported no known vulnerabilities for the software it detected.</p>}
          {total>0 && !visible.length && <p>No displayed findings at this severity.</p>}
          {visible.map((item,i)=><article key={i}>
            <strong>{levels[item.level]} · {item.code}</strong>
            <p>{item.package} · Installed {item.installed}</p>
            <p>{item.fixed?"Fixed in "+item.fixed:"No fixed version reported"}</p>
          </article>)}
        </div>
        <div className="sheet-actions"><button className="btn" onClick={()=>dialog.current?.close()}>Close</button></div>
      </>}
    </dialog>
  </section>;
}

import { useEffect, useMemo, useRef, useState } from "react";
import { executeRun, planRun, type Outcome, type Step } from "../domain/collectionRun";
import { pathNames } from "../domain/requests";
import { publishedServices } from "../domain/serviceLink";
import { simulateHttp } from "../demo/requests";
import { followsRedirects } from "../state/preferences";
import { cancelRequest, demo, desktop, exportCollection, sendRequest, type Container } from "../inventory";
import type { ApiStore } from "../state/useApiLibrary";
import { ConfirmDialog } from "./ConfirmDialog";

export function CollectionRunner({store,rows,root,close}:{
  store:ApiStore; rows:Container[]; root:string; close:()=>void;
}) {
  const [steps,set] = useState<Step[]>([]);
  const [report,record] = useState<Outcome[]>([]);
  const [started,start] = useState("");
  const [keepGoing,allowFailures] = useState(false);
  const [busy,wait] = useState(false);
  const [error,fail] = useState("");
  const running = useRef<AbortController | null>(null);
  const selected = new Set(steps.map(s=>s.request.id));
  const groups = store.lib.groups.filter(g => g.id === root || g.parent === root);
  const available = store.lib.requests.filter(r => groups.some(g=>g.id === r.group));
  const review = useMemo(() => {
    try { return {plan:planRun(steps,store.env,publishedServices(rows))}; }
    catch (e) { return {error:e instanceof Error ? e.message : "Review the selected requests."}; }
  },[steps,store.env,rows]);
  useEffect(()=>()=>running.current?.abort(),[]);
  function edit(next:Step[]) {
    set(next); record([]); start(""); fail("");
  }
  function move(i:number,delta:number){
    const next=steps.slice();
    next.splice(i+delta,0,...next.splice(i,1));
    edit(next);
  }
  async function run() {
    if (!review.plan || running.current) return;
    const controller = new AbortController();
    running.current = controller;
    wait(true); record([]); start(new Date().toISOString()); fail("");
    try {
      await executeRun(review.plan,async draft => {
        if (demo) return simulateHttp(draft,rows);
        if (!desktop) throw Error();
        const cancel = () => void cancelRequest(draft.id).catch(()=>{});
        controller.signal.addEventListener("abort",cancel);
        try { return await sendRequest({...draft,redirects:draft.redirects && followsRedirects()}); }
        finally { controller.signal.removeEventListener("abort",cancel); }
      },controller.signal,row => record(old=>[...old,row]),keepGoing);
    } finally { running.current = null; wait(false); }
  }
  async function save() {
    const data = JSON.stringify({format:"stacklab-run-v1",started,demo,total:steps.length,
      passed:report.length===steps.length && report.every(r=>r.result==="Passed"),steps:report},null,2);
    try {
      if (desktop) await exportCollection(data);
      else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([data],{type:"application/json"}));
        a.download = "stacklab-run.json"; a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),10000);
      }
    } catch { fail("Could not export report."); }
  }
  const writes = steps.some(s=>!["GET","HEAD","OPTIONS"].includes(s.request.method));
  return <ConfirmDialog open title="Run collection" cancel={busy ? "Stop" : "Close"}
    onClose={()=>busy ? running.current?.abort() : close()} onConfirm={run}
    blocked={!review.plan || busy || (!demo && !desktop)} danger={writes}
    confirm={busy ? "Running…" : writes ? "Run including writes" : "Run selected"} error={error}>
    <p>{demo ? "Simulated responses" : "Live HTTP"} · {store.env?.name ?? "No environment"}. Select saved requests in execution order. Session authentication and unsaved edits are excluded.</p>
    <fieldset className="run-picker" disabled={busy}>
      <div className="run-order">
        <strong>{steps.length} of {available.length} selected</strong>
        <button className="btn small" disabled={!available.length || available.length>50}
          onClick={()=>edit(available.map(request=>steps.find(s=>s.request.id===request.id)??{request,values:{}}))}>Select all</button>
        <button className="btn small" disabled={!steps.length} onClick={()=>edit([])}>Clear</button>
      </div>
      {available.map(request => <label className="api-check" key={request.id}>
        <input type="checkbox" className="sl-check" checked={selected.has(request.id)} disabled={steps.length>=50&&!selected.has(request.id)}
          onChange={e=>edit(e.target.checked ? [...steps,{request,values:{}}] : steps.filter(s=>s.request.id!==request.id))}/>
        {request.method} {request.name}
      </label>)}
      {!available.length && <p>Save a request in this collection first.</p>}
      {steps.map(({request,values},i)=><div key={request.id}>
        <div className="run-order"><strong>{i+1}. {request.method} {request.name}</strong>
          <button className="btn small" aria-label={"Move "+request.name+" up"} disabled={!i} onClick={()=>move(i,-1)}>Up</button>
          <button className="btn small" aria-label={"Move "+request.name+" down"} disabled={i===steps.length-1} onClick={()=>move(i,1)}>Down</button>
        </div>
        <p className="mono">{review.plan?.[i].origin} · {request.url.split("?")[0]}</p>
        {pathNames(request.url).map(name=><label className="field" key={name}>{name}
          <input value={Object.hasOwn(values,name) ? values[name] : ""} maxLength={512} autoComplete="off"
            placeholder={i ? "Value or @/id from previous JSON" : "Path value"}
            onChange={e=>edit(steps.map((s,j)=>i===j ? {...s,values:{...values,[name]:e.target.value}} : s))}/>
        </label>)}
      </div>)}
    </fieldset>
    {review.error && <p>{review.error}</p>}
    {writes && <p>Writes can change server data. Stopping cannot undo a request.</p>}
    <label className="api-check"><input type="checkbox" className="sl-check" checked={keepGoing} disabled={busy}
      onChange={e=>{allowFailures(e.target.checked);edit(steps);}}/>Continue independent requests after failures</label>
    <p>{keepGoing?"Chained requests are skipped if the previous step fails.":"Stops at the first failure."} Without a saved status check, only 2xx passes.</p>
    <div className="run-results" role="status">
      {(busy || report.length>0) && <strong>{report.length}/{steps.length} complete · {report.filter(r=>r.result==="Passed").length} passed · {report.filter(r=>r.result==="Skipped").length} skipped</strong>}
      {report.map(r=><div key={r.step} data-tone={r.result==="Passed"?"mint":"danger"}>
      {r.step}. {steps[r.step-1]?.request.name} · {r.result} {r.status} {r.ms !== undefined && r.ms+" ms"}
      {r.checks.filter(c=>!c.passed).map(c=><p key={c.label}>{c.label}</p>)}
    </div>)}</div>
    {!!report.length && !busy && <button className="btn" onClick={save}>Export JSON report</button>}
  </ConfirmDialog>;
}

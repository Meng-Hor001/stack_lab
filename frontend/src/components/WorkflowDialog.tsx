import { useState } from "react";
import { exportCollection, healthPort, runtimeClient, type Container } from "../inventory";
import { commandError } from "../ipc/errors";
import { ConfirmDialog } from "./ConfirmDialog";
import { Select } from "./Select";

export function WorkflowDialog({row,close,refresh}:{row:Container;close:()=>void;refresh:()=>Promise<unknown>}) {
  const ports=row.ports.filter(healthPort);
  const [port,choose]=useState(0);
  const [start,setStart]=useState(false);
  const [checks,setChecks]=useState([{path:"/health",expect:200}]);
  const [result,show]=useState<Awaited<ReturnType<ReturnType<typeof runtimeClient>["runWorkflow"]>>>();
  const [error,fail]=useState("");
  const [pending,wait]=useState("");
  const runtime=row.runtime;
  const invalid=!runtime?.connection?.generation || !ports[port] ||
    checks.some(c=>!/^\/(?!\/)[^?#\\\s]{0,511}$/.test(c.path) || !Number.isInteger(c.expect) || c.expect<100 || c.expect>599);
  async function run(save:boolean) {
    if (pending || invalid || !runtime?.connection?.generation) return;
    fail("");
    show(undefined);
    wait(save?"Saving…":"Running…");
    try {
      const document=JSON.stringify({engine:runtime.engine,server:runtime.server,container:row.id,name:row.name,
        port:ports[port],start,wait_ms:1000,checks},null,2);
      if (save) await exportCollection(document);
      else {
        const report=await runtimeClient(runtime.engine).runWorkflow(row.id,runtime.connection.generation,document);
        show(report);
        if(report.history==="saved") window.dispatchEvent(new Event("stacklab-history"));
      }
    } catch(e) {
      const problem=commandError(e);
      if (problem.code!=="cancelled") fail(problem.message);
    } finally {
      if (!save) await refresh();
      wait("");
    }
  }
  return <ConfirmDialog open title="Local workflow" confirm="Run checks" cancel="Close" blocked={invalid}
    facts={[["Container",row.name],["Runtime",runtime?.label]]}
    description="Send up to six GET requests in order. Stop at the first failure. No credentials or retries."
    pending={pending || undefined} error={error} onClose={close} onConfirm={()=>void run(false)}>
    <fieldset className="grid gap-3" disabled={!!pending} onChange={()=>show(undefined)}>
      <label className="field">Published port
        <Select aria-label="Workflow port" value={port} onChange={e=>choose(Number(e.target.value))}>
          {ports.map((p,i)=><option key={i} value={i}>127.0.0.1:{p.host} → {p.target}</option>)}
        </Select>
      </label>
      <label><input type="checkbox" checked={start} onChange={e=>setStart(e.target.checked)}/> Start if stopped, wait one second and leave running</label>
      {checks.map((c,i)=><div className="flex gap-2 items-end" key={i}>
        <label className="field flex-1">GET path {i+1}<input value={c.path} maxLength={512}
          onChange={e=>setChecks(checks.map((r,j)=>i===j?{...r,path:e.target.value}:r))}/></label>
        <label className="field w-24">Expected<input type="number" min={100} max={599} value={c.expect||""}
          onChange={e=>setChecks(checks.map((r,j)=>i===j?{...r,expect:Number(e.target.value)}:r))}/></label>
        <button type="button" className="btn" disabled={checks.length===1} onClick={()=>{show(undefined);setChecks(checks.filter((_,j)=>j!==i));}}>Remove</button>
      </div>)}
      <div className="flex gap-2">
        <button className="btn" disabled={checks.length>=6} onClick={()=>{show(undefined);setChecks([...checks,{path:"/",expect:200}]);}}>Add check</button>
        <button className="btn" disabled={invalid} onClick={()=>void run(true)}>Save CLI workflow</button>
      </div>
      <small>Workflow files include the target ID and paths. Leave out secrets, query strings and fragments.</small>
    </fieldset>
    {result && <div role="status"><strong>{result.passed?"Checks passed":"Check failed"}</strong>
      <p>{result.history==="saved"?"Saved in Settings → Request history":result.history==="disabled"?"History disabled":"Report could not be saved. The checks already ran."}</p>
      {result.steps.map(step=><p key={step.index}>{step.index}. HTTP {step.actual} · expected {step.expected} · {step.ms} ms</p>)}</div>}
  </ConfirmDialog>;
}

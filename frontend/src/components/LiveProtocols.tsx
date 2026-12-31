import {useEffect,useState} from "react";
import {grpcCall,protoMethods} from "../inventory";
import {commandError} from "../ipc/errors";
import {keepDraft,protocolDrafts} from "../state/openTabs";

export function LiveGrpc({workspace}:{workspace:string}){
  const [kept]=useState(()=>protocolDrafts(workspace).rpc);
  const [address,host]=useState(kept?.address ?? "");
  const [method,choose]=useState(kept?.method ?? "");
  const [message,edit]=useState(kept?.message || "{}");
  const [plain,toggle]=useState(kept?.plain ?? false);
  const [busy,wait]=useState(false);
  const [output,show]=useState("");
  const [schema,setSchema]=useState<{source:string;methods:string[]}|undefined>(kept?.schema);
  useEffect(()=>{if(address||method||schema||message!=="{}"||kept)keepDraft(workspace,{rpc:{address,method,message,plain,schema}});},[address,method,message,plain,schema]);
  async function load(file:File){
    wait(true);show("");setSchema(undefined);choose("");
    try {
      if(file.size>262144) throw Error("Use a .proto up to 256 KiB.");
      const source=await file.text();
      const methods=await protoMethods(source);
      setSchema({source,methods});choose(methods[0]);
    }catch(e){show(commandError(e).message);}
    finally {wait(false);}
  }
  async function call(list:boolean){
    if(busy) return;
    wait(true);show("");
    try {show(await grpcCall(address.trim(),list?"":method.trim(),plain,list?"":message,schema?.source ?? null) || "Completed without a message.");}
    catch(e){show(commandError(e).message);}
    finally {wait(false);}
  }
  return <div className="live-protocol"><form onSubmit={e=>{e.preventDefault();void call(false);}}>
    <h2>gRPC</h2><p>Import a self-contained .proto for native unary calls. Reflection mode requires grpcurl on PATH. Calls time out after 25 seconds. Leaving does not undo writes.</p>
    <fieldset disabled={busy}>
      <label className="field">Server<input placeholder="localhost:50051" value={address} onChange={e=>host(e.target.value)}/></label>
      <label className="api-check"><input type="checkbox" checked={plain} onChange={e=>toggle(e.target.checked)}/>Plaintext on loopback</label>
      <label className="field">Local .proto (optional)<input type="file" accept=".proto" onChange={e=>{
        const file=e.target.files?.[0];e.target.value="";if(file)void load(file);
      }}/></label>
      {schema ? <>
        <button type="button" className="btn" onClick={()=>{setSchema(undefined);choose("");show("");}}>Use server reflection</button>
        <label className="field">Unary method<select value={method} onChange={e=>choose(e.target.value)}>
          {schema.methods.map(name=><option key={name}>{name}</option>)}
        </select></label>
      </> : <><button type="button" className="btn" disabled={!address.trim()} onClick={()=>void call(true)}>List services</button>
      <label className="field">Method<input placeholder="package.Service/Method" value={method} onChange={e=>choose(e.target.value)}/></label></>}
      <label className="field">JSON message<textarea className="mono" rows={7} value={message} onChange={e=>edit(e.target.value)}/></label>
      <button className="btn primary" disabled={!address.trim() || !method.trim()}>Invoke</button>
    </fieldset>
    <pre role="status">{busy?"Waiting for server…":output}</pre>
  </form></div>;
}

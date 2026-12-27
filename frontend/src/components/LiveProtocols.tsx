import {useEffect,useRef,useState} from "react";
import {cancelRequest,grpcCall,protoMethods,sendRequest} from "../inventory";
import {bearer,oauthOrigin,tokenRequest,beginCode,exchange,session,type Session} from "../domain/oauthClient";
import {commandError} from "../ipc/errors";
import {keepDraft,protocolDrafts} from "../state/openTabs";

export function ClientGrant({back,apply}:{back:()=>void;apply:(url:string,token:Session)=>void}) {
  const [code,choose]=useState(false);
  const [flow,start]=useState<Awaited<ReturnType<typeof beginCode>> & {resource:string}>();
  const [busy,wait]=useState(false);
  const [error,fail]=useState("");
  const current=useRef("");
  useEffect(()=>()=>{if(current.current) void cancelRequest(current.current).catch(()=>{}); current.current="";},[]);
  return <div className="live-protocol"><form onSubmit={async e=>{
    e.preventDefault();
    if(current.current) return;
    const form=new FormData(e.currentTarget);
    const field=(name:string)=>String(form.get(name)??"").trim();
    try {
      const url=flow?.resource ?? field("resource");
      oauthOrigin(url);
      if(code && !flow) {
        wait(true); fail("");
        start({resource:url,...await beginCode(field("authorize"),field("token"),field("client"),field("redirect"),field("scope"))});
        return;
      }
      const request=flow ? exchange(flow,field("callback")) : tokenRequest(field("token"),field("client"),String(form.get("secret")),field("scope"));
      current.current=request.id;
      wait(true); fail("");
      const started=Date.now();
      const reply=await sendRequest(request);
      if(current.current===request.id) apply(url,flow ? session(reply,started,flow.endpoint,flow.client) : bearer(reply,started));
    } catch { fail("Token unavailable. Verify endpoints, credentials, scope and callback. Restart sign-in if the code expired."); }
    finally {current.current="";wait(false);}
  }}>
    <h1>OAuth 2.0</h1><label className="field">Grant type<select disabled={busy} value={code?"code":"client"} onChange={e=>{choose(e.target.value==="code");start(undefined);fail("");}}>
      <option value="client">Client credentials</option><option value="code">Authorization code with PKCE</option>
    </select></label>
    <p>Tokens stay in this HTTP tab. Verify both destinations before continuing.</p>
    <fieldset disabled={busy || !!flow}>
      {code && <><label className="field">Authorization endpoint<input required name="authorize" type="url"/></label>
      <label className="field">Registered loopback redirect URI<input required name="redirect" type="url" placeholder="http://127.0.0.1:8765/callback"/></label></>}
      <label className="field">Token endpoint<input required name="token" type="url" placeholder="https://auth.example.com/token"/></label>
      <label className="field">Client ID<input required name="client" autoComplete="off"/></label>
      {!code && <label className="field">Client secret<input required type="password" name="secret" autoComplete="off"/></label>}
      <label className="field">Scope (optional)<input name="scope"/></label>
      <label className="field">API request URL<input required name="resource" type="url" placeholder="https://api.example.com/orders"/></label>
    </fieldset>
    {flow && <>
      <p>Copy this link into your browser. After signing in, paste the full redirected address here within ten minutes. The loopback page may fail to load. Use a port with no running service.</p>
      <label className="field">Sign-in link<input readOnly value={flow.url} onFocus={e=>e.target.select()}/></label>
      <label className="field">Redirected address<input type="password" required autoComplete="off" name="callback"/></label>
      <button className="btn" type="button" disabled={busy} onClick={()=>{start(undefined);fail("");}}>Restart sign-in</button>
    </>}
    {error && <p role="alert">{error}</p>}
    <div><button className="btn primary" disabled={busy}>{busy?"Requesting…":code && !flow?"Create sign-in link":"Request token and open HTTP"}</button>
    <button type="button" className="btn" onClick={back}>Back to HTTP</button></div>
  </form></div>;
}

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

import {useEffect,useRef,useState} from "react";
import {cancelRequest,grpcCall,sendRequest} from "../inventory";
import {bearer,oauthOrigin,tokenRequest} from "../domain/oauthClient";
import {commandError} from "../ipc/errors";

export function ClientGrant({back,apply}:{back:()=>void;apply:(url:string,token:ReturnType<typeof bearer>)=>void}) {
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
      const url=field("resource");
      oauthOrigin(url);
      const request=tokenRequest(field("token"),field("client"),String(form.get("secret")),field("scope"));
      current.current=request.id;
      wait(true); fail("");
      const started=Date.now();
      const reply=await sendRequest(request);
      if(current.current===request.id) apply(url,bearer(reply,started));
    } catch { fail("Token unavailable. Verify HTTPS or loopback URLs, client credentials, scope and bearer support."); }
    finally {current.current="";wait(false);}
  }}>
    <h1>OAuth 2.0</h1><h2>Client credentials</h2>
    <p>Use client_secret_basic. The bearer token stays in this HTTP tab. Verify both destinations before continuing.</p>
    <fieldset disabled={busy}>
      <label className="field">Token endpoint<input required name="token" type="url" placeholder="https://auth.example.com/token"/></label>
      <label className="field">Client ID<input required name="client" autoComplete="off"/></label>
      <label className="field">Client secret<input required type="password" name="secret" autoComplete="off"/></label>
      <label className="field">Scope (optional)<input name="scope"/></label>
      <label className="field">API request URL<input required name="resource" type="url" placeholder="https://api.example.com/orders"/></label>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <div><button className="btn primary" disabled={busy}>{busy?"Requesting…":"Request token and open HTTP"}</button>
    <button type="button" className="btn" onClick={back}>Back to HTTP</button></div>
  </form></div>;
}

export function LiveGrpc(){
  const [address,host]=useState("");
  const [method,choose]=useState("");
  const [message,edit]=useState("{}");
  const [plain,toggle]=useState(false);
  const [busy,wait]=useState(false);
  const [output,show]=useState("");
  async function call(list:boolean){
    if(busy) return;
    wait(true);show("");
    try {show(await grpcCall(address.trim(),list?"":method.trim(),plain,list?"":message) || "Completed without a message.");}
    catch(e){show(commandError(e).message);}
    finally {wait(false);}
  }
  return <div className="live-protocol"><form onSubmit={e=>{e.preventDefault();void call(false);}}>
    <h2>gRPC</h2><p>Requires grpcurl on PATH and server reflection. Calls time out after 25 seconds. Leaving does not undo writes.</p>
    <fieldset disabled={busy}>
      <label className="field">Server<input placeholder="localhost:50051" value={address} onChange={e=>host(e.target.value)}/></label>
      <label className="api-check"><input type="checkbox" checked={plain} onChange={e=>toggle(e.target.checked)}/>Plaintext on loopback</label>
      <button type="button" className="btn" disabled={!address.trim()} onClick={()=>void call(true)}>List services</button>
      <label className="field">Method<input placeholder="package.Service/Method" value={method} onChange={e=>choose(e.target.value)}/></label>
      <label className="field">JSON message<textarea className="mono" rows={7} value={message} onChange={e=>edit(e.target.value)}/></label>
      <button className="btn primary" disabled={!address.trim() || !method.trim()}>Invoke</button>
    </fieldset>
    <pre role="status">{busy?"Waiting for server…":output}</pre>
  </form></div>;
}

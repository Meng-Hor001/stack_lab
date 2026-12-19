import { useEffect, useRef, useState } from "react";
import { orders, rpcAddress, simulateRpc, streamStates, type RpcMethod, type RpcReply, type RpcSchema } from "../demo/grpc";
import { demo } from "../inventory";
import { ApiPanes } from "./ApiPanes";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { jsonSyntax } from "./JsonSyntax";
import { Select } from "./Select";

const tabs = ["Message","Metadata","Auth"] as const;
type Message = { time:string; body:string };
type Call = { id:number; method?:string; address:string; tls:boolean; message:string; tab:typeof tabs[number];
  schema?:RpcSchema; unavailable?:boolean; error?:string; pending?:boolean; reply?:RpcReply; stream?:Message[]; ended?:string };
const blank = (id:number, schema?:RpcSchema):Call => ({id,address:demo ? rpcAddress : "",tls:true,message:"",tab:"Message",schema});
const kind = (m:RpcMethod) => m.stream ? "server streaming" : "unary";
const numbered = (text:string) => text.split("\n").map((line,i) => <span className="api-line" key={i}>{jsonSyntax(line)}</span>);

/** Simulated calls only. The desktop backend has no gRPC transport yet, so live mode cannot invoke anything. */
export function GrpcClient({ stacked, reference, openAuth, clearAuth }: {
  stacked:boolean; reference?:string; openAuth:()=>void; clearAuth:()=>void;
}) {
  const [calls,setCalls] = useState(() => [blank(1)]);
  const [active,activate] = useState(1);
  const [importing,review] = useState(false);
  const next = useRef(2);
  const timers = useRef(new Map<number,number[]>());
  const call = calls.find(c => c.id === active) ?? calls[0];
  const { schema } = call;
  const method = schema?.methods.find(m => m.name === call.method);
  const patch = (id:number, change:Partial<Call> | ((old:Call)=>Partial<Call>)) =>
    setCalls(old => old.map(c => c.id === id ? {...c,...(typeof change === "function" ? change(c) : change)} : c));
  function later(id:number, ms:number, run:()=>void) {
    timers.current.set(id,[...(timers.current.get(id) ?? []),window.setTimeout(run,ms)]);
  }
  function stop(id:number) {
    timers.current.get(id)?.forEach(timer => window.clearTimeout(timer));
    timers.current.delete(id);
  }
  useEffect(() => () => timers.current.forEach(list => list.forEach(timer => window.clearTimeout(timer))),[]);
  const began = useRef(0);
  const reset = {reply:undefined,stream:undefined,ended:undefined,error:undefined};
  function add() {
    const id = next.current++;
    setCalls(old => [...old,blank(id,schema)]);
    activate(id);
  }
  function close(id:number) {
    stop(id);
    const remaining = calls.filter(c => c.id !== id);
    if (!remaining.length) remaining.push(blank(next.current++));
    setCalls(remaining);
    if (id === active) activate(remaining[Math.max(0,calls.findIndex(c => c.id === id) - 1)].id);
  }
  function choose(m:RpcMethod) {
    if (call.pending) return;
    patch(call.id,{...reset,method:m.name,message:call.method === m.name ? call.message : m.sample,tab:"Message",unavailable:false});
  }
  function reflect() {
    if (call.address === rpcAddress && call.tls) patch(call.id,{...reset,schema:orders("server reflection"),unavailable:false,method:undefined});
    else patch(call.id,{...reset,schema:undefined,method:undefined,unavailable:true});
  }
  function invoke() {
    if (!method || call.pending) return;
    const id = call.id;
    let reply:RpcReply;
    try { reply = simulateRpc(call.tls ? call.address : "",call.message); }
    catch (e) { patch(id,{...reset,error:(e as Error).message}); return; }
    began.current = Date.now();
    patch(id,{...reset,pending:true,stream:method.stream && !reply.code ? [] : undefined});
    if (method.stream && !reply.code) {
      const orderId = JSON.parse(call.message).orderId;
      streamStates.forEach((state,i) => later(id,250 + i * 302,() => patch(id,old => ({stream:[...(old.stream ?? []),
        {time:new Date().toISOString().slice(11,23),body:JSON.stringify({orderId,state})}]}))));
    } else later(id,reply.code === 4 ? 1500 : 450,() => patch(id,{pending:false,reply}));
  }
  function cancel() {
    stop(call.id);
    const seconds = ((Date.now() - began.current) / 1000).toFixed(1) + " s";
    patch(call.id,old => old.stream ? {pending:false,ended:seconds} : {pending:false,reply:{code:1,status:"CANCELLED",ms:seconds,body:"",trailers:[]}});
  }
  const { reply, stream } = call;
  const tone = !reply || reply.code === 0 ? "mint" : reply.code === 4 ? "danger" : "amber";
  const invokable = demo && !!method && !!call.address;
  return <>
    <div className="api-workbench">
      <aside className="api-library" aria-label="gRPC services">
        <div className="library-heading"><h2>Services and methods</h2></div>
        {!schema ? <div className="rpc-empty"><strong>No schema loaded</strong><span>Use server reflection or review a local .proto file.</span></div> : <>
          <div className="rpc-service"><code>{schema.package}</code><strong>{schema.service}</strong></div>
          {schema.methods.map(m => <button key={m.name} className="rpc-method" aria-pressed={call.method === m.name} onClick={() => choose(m)}>
            <code>{m.name}</code><small>{m.stream ? "Server streaming" : "Unary"}</small></button>)}
        </>}
      </aside>
      <div className="api-workarea">
        <div className="api-strip"><div className="api-tabs">
          {calls.map(c => <div key={c.id} data-active={c.id === call.id}>
            <button aria-pressed={c.id === call.id} onClick={() => activate(c.id)}><b data-method="RPC">RPC</b><span>{c.method ?? "New call"}</span></button>
            <button aria-label={"Close call " + c.id} onClick={() => close(c.id)}><Icon name="close" size={12}/></button></div>)}
          </div><button className="icon-btn" aria-label="New call" onClick={add}><Icon name="plus" size={16}/></button></div>
        <form className="api-address" onSubmit={e => { e.preventDefault(); invoke(); }}>
          <div className="api-url" data-method="RPC">
            <Select aria-label="Connection security" value={call.tls ? "TLS" : "Plain"} disabled={call.pending} onChange={e => patch(call.id,{tls:e.target.value === "TLS"})}>
              <option>TLS</option><option>Plain</option></Select>
            <div><input aria-label="gRPC server address" value={call.address} disabled={call.pending} spellCheck={false} autoComplete="off"
              placeholder="host:port" onChange={e => patch(call.id,{...reset,address:e.target.value})}/></div>
          </div>
          <button type="button" className="btn" disabled={!demo || call.pending || !call.address} onClick={reflect}>Reflect</button>
          <button type="button" className="btn" disabled={!demo || call.pending} onClick={() => review(true)}>Import .proto</button>
          {call.pending ? <button type="button" className={stream ? "btn outline-danger" : "btn"} onClick={cancel}>{stream ? "Cancel stream" : "Cancel"}</button> :
            <button className="btn primary" disabled={!invokable}>{method?.stream ? "Start stream" : "Invoke"}</button>}
        </form>
        <ApiPanes stacked={stacked} label="Resize request and response" request={<section className="api-request">
          <div className="api-bar"><h2>Request</h2><span className="rpc-target"><Icon name="server" size={14}/>{method ? method.name + ", " + kind(method) : "No method selected"}</span></div>
          <div className="text-tabs api-tabset">{tabs.map(t => <button key={t} aria-pressed={t === call.tab} onClick={() => patch(call.id,{tab:t})}>{t}</button>)}</div>
          {call.tab === "Message" && (method ? <>
            <label className="rpc-message"><pre aria-hidden="true">{numbered(call.message)}</pre>
              <textarea aria-label="Request message" spellCheck={false} value={call.message} disabled={call.pending} rows={call.message.split("\n").length}
                onChange={e => patch(call.id,{message:e.target.value,error:undefined})}/></label>
            <p className="rpc-foot">{reference ? "Authorization metadata: Bearer ••••••••" : "Request schema: " + method.input}</p>
          </> : <div className="api-content">
            {!demo && <div className="banner banner-amber"><Icon name="info" size={18}/><div><strong>gRPC calls are not available yet</strong>This version sends HTTP requests only. Open the demo to preview this screen.</div></div>}
            {call.unavailable && <div className="banner banner-amber" role="status"><Icon name="info" size={18}/><div><strong>Server reflection is unavailable</strong>Review a local .proto file to discover the same methods.</div></div>}
            <h3>Select a method</h3>
            <p className="api-note">{schema ? "Schema source: " + schema.source + ". Choose a method to load its request fields." : "The request body follows the selected protobuf message."}</p></div>)}
          {call.tab === "Metadata" && <div className="api-content"><div className="rpc-meta">
              <label className="field">Key<input className="mono" readOnly value="authorization"/></label>
              <label className="field">Value<input className="mono" readOnly value={reference ? "Bearer ••••••••" : ""} placeholder="Not configured"/></label></div>
            <p className="api-note">{reference ? "Credential reference: " + reference : "Set a credential in Auth to include authorization metadata"}</p></div>}
          {call.tab === "Auth" && <div className="api-content">{reference ? <div className="api-card" data-tone="mint"><Icon name="check" size={18}/>
              <div><strong>OAuth 2.0, Bearer</strong><code>authorization: Bearer ••••••••</code><span>Credential reference: {reference}</span>
                <button type="button" className="btn" onClick={clearAuth}>Clear credential</button></div></div> :
            <><h3>No credential</h3><p className="api-note">Calls are sent without authorization metadata.</p><button type="button" className="btn" onClick={openAuth}>Set up OAuth 2.0</button></>}</div>}
        </section>} response={<section className="api-response">
          <div className="api-bar"><h2>{method?.stream ? "Stream messages" : "Response"}</h2>
            {(reply || stream) && <span className="api-status" role="status">
              {reply ? <><b data-tone={tone}>{reply.status}, gRPC {reply.code}</b><i>{reply.ms}</i></> :
                call.ended ? <><b data-tone="amber">CANCELLED, gRPC 1</b><i>{call.ended}</i></> : <b data-tone="mint">Stream open</b>}</span>}</div>
          {call.pending && !stream && <div className="api-progress" aria-hidden="true"/>}
          {call.error ? <div className="api-notes"><div className="banner banner-danger" role="alert"><Icon name="info" size={18}/><div><strong>Message not sent</strong>{call.error}</div></div></div> :
          stream ? <>
            {stream.map((m,i) => <div key={i} className="rpc-event"><i>{i+1}</i><time>{m.time}</time><small>{new TextEncoder().encode(m.body).length} B</small><code>{m.body}</code></div>)}
            {call.ended ? <p className="api-hint">Stream cancelled by the client. {stream.length} {stream.length === 1 ? "message" : "messages"} kept</p> :
              <p className="api-hint"><span className="dot">Listening for the next server message</span></p>}</> :
          reply?.code === 4 ? <div className="api-notes"><div className="banner banner-danger" role="alert"><Icon name="info" size={18}/><div><strong>The call exceeded its deadline</strong>No response message was received before the 5-second deadline.</div></div></div> :
          reply ? <>
            {reply.body ? <pre className="rpc-body" tabIndex={0}>{numbered(reply.body)}</pre> :
              <p className="api-hint">{reply.code === 1 ? "The call was cancelled before a response arrived" : "The server returned no message"}</p>}
            {reply.trailers.length > 0 && <div className="rpc-trailers"><h3>Trailing metadata</h3>{reply.trailers.map(([name,value]) => <div key={name}><code>{name}</code><code>{value}</code></div>)}</div>}</> :
          <p className="api-hint" role="status">{call.pending ? "Waiting for a response message…" : method?.stream ? "Start the stream to see server messages" : method ? "Invoke the method to see the response" : "Invoke a method to see the response"}</p>}
        </section>}/>
      </div>
    </div>
    <footer>{call.tls ? "TLS, verify server. 5 s deadline" : "Plain text connection. 5 s deadline"}<span>Unsaved drafts and session auth clear on exit</span></footer>
    <ConfirmDialog open={importing} title="Review .proto import" description="Load method and message definitions from a local schema."
      confirm="Import schema" onClose={() => review(false)} onConfirm={() => {
        review(false);
        patch(call.id,{...reset,schema:orders("orders.proto"),method:undefined,unavailable:false});
      }}>
      <div className="proto-file"><div><Icon name="files" size={16}/><code>orders.proto</code><small>stacklab.orders.v1.OrderService</small></div>
        {orders("").methods.map(m => <div key={m.name}><code>{m.name}</code><span>{m.stream ? "Server streaming" : "Unary"}</span></div>)}</div>
      <small className="sheet-note">Local dependencies only</small>
    </ConfirmDialog>
  </>;
}

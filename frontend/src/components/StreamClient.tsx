import {useEffect,useRef,useState} from "react";
import {streamOpen,streamControl} from "../inventory";
import {commandError} from "../ipc/errors";
import {keepDraft,protocolDrafts} from "../state/openTabs";

type Entry = {time:string; name:string; text:string};
export function StreamClient({workspace}:{workspace:string}) {
  const [kept]=useState(()=>protocolDrafts(workspace).stream);
  const [url,edit]=useState(kept?.url ?? "");
  const [state,status]=useState<"Offline"|"Connecting"|"Connected">("Offline");
  const [error,fail]=useState("");
  const [message,write]=useState(kept?.message ?? "");
  const [events,update]=useState<Entry[]>([]);
  const current=useRef("");
  const live=state==="Connected";
  const websocket=/^wss?:/i.test(url.trim());
  function append(name:string,text:string){
    const entry={name,text,time:new Date().toLocaleTimeString()};
    update(old=>[entry,...old.slice(0,99)]);
  }
  function disconnect(){
    const id=current.current;
    current.current="";
    if(id) void streamControl(id,null).catch(()=>{});
  }
  useEffect(()=>()=>disconnect(),[]);
  useEffect(()=>{if(url||message||kept)keepDraft(workspace,{stream:{url,message}});},[url,message]);
  async function connect(){
    if(current.current) return;
    const id=crypto.randomUUID();
    current.current=id;
    status("Connecting");fail("");update([]);
    try {
      await streamOpen(id,url.trim(),([name,text])=>{
        if(current.current!==id)return;
        if(!name)status("Connected");
        else append(name,text);
      });
    } catch(e){if(current.current===id)fail(commandError(e).message);}
    finally {if(current.current===id){current.current="";status("Offline");}}
  }
  async function send(){
    const id=current.current;
    if(!live || !id || !websocket)return;
    fail("");
    try {
      await streamControl(id,message);
      if(current.current===id)append("queued",message);
    } catch(e){if(current.current===id)fail(commandError(e).message);}
  }
  return <div className="live-protocol">
    <h2>WebSocket and server-sent events</h2>
    <p>Use WSS for WebSocket or HTTPS for SSE. Plaintext connections require loopback. Switching protocols closes the connection.</p>
    <form onSubmit={e=>{e.preventDefault();void connect();}}>
      <label className="field">Stream URL<input type="url" className="mono" required maxLength={4096} autoComplete="off"
        placeholder="wss://example.com/chat or https://example.com/events" disabled={state!=="Offline"}
        value={url} onChange={e=>{edit(e.target.value);fail("");}}/></label>
      <div>{state==="Offline" ? <button disabled={!url.trim()} className="btn primary">Connect</button> :
        <button type="button" className="btn" onClick={()=>{disconnect();status("Offline");}}>{live?"Disconnect":"Cancel"}</button>}
        <span role="status">{state}</span></div>
      {websocket && <><label className="field">Text message<textarea rows={3} className="mono" value={message}
        onChange={e=>write(e.target.value)} maxLength={65536}/></label>
        <button className="btn" type="button" disabled={!live} onClick={()=>void send()}>Send message</button></>}
      {error && <div role="alert">{error}</div>}
    </form>
    <h3>Recent messages <button className="btn ghost" disabled={!events.length} onClick={()=>update([])}>Clear</button></h3>
    <p>Newest first. Shows the last 100 messages. Capture stops at 1,000 incoming messages or 4 MiB.</p>
    <ol className="stream-events">{events.map(({time,name,text},i)=><li key={i}>
      <small>{time} · {name}</small><pre>{text}</pre>
    </li>)}</ol>
  </div>;
}

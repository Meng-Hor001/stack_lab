import {useState,useEffect} from "react";
import {apiCredentials} from "../inventory";
import type {Auth,Credential,CredentialAction} from "../domain/requests";
import {targetKey, type Link} from "../domain/serviceLink";
import {commandError} from "../ipc/errors";

export function StoredAuth({workspace,origin,link,stale,auth,selected,choose}:{
  workspace:string; origin:string; link?:Link; stale:boolean; auth:Auth|null;
  selected:string; choose:(id:string)=>void;
}) {
  const [refs,set] = useState<Credential[]>([]);
  const [busy,wait] = useState(false);
  const [message,report] = useState("");
  async function apply(action:CredentialAction) {
    wait(true);
    report("");
    try {
      const next = await apiCredentials(workspace,action);
      set(next);
      if (action.kind === "save") report("Saved in OS credential store.");
      if (action.kind === "remove" && action.id === selected) choose("");
    } catch (e) { report(commandError(e).message); }
    finally {wait(false);}
  }
  useEffect(()=>{void apply({kind:"list"});},[workspace]);
  return <section className="api-stored">
    <h3>OS credential store</h3>
    {auth && <button type="button" className="btn small" disabled={busy || stale || !auth.secret || auth.secret.includes("{{") || auth.name.includes("{{")}
      onClick={()=>void apply({kind:"save",auth,link})}>Save credential for {origin}</button>}
    {refs.map(r=>{
      const matches = !stale && r.origin===origin && (r.binding ?
        !!link && targetKey(r.binding)===targetKey(link) : !link);
      return <div key={r.id}>
        <span>{r.origin}<small>{r.binding?.container.slice(0,12) ?? "Any service"}, {r.id.slice(0,8)}</small></span>
        <button type="button" className="btn small" disabled={busy || !matches} aria-pressed={selected===r.id}
          onClick={()=>choose(selected===r.id ? "" : r.id)}>{selected===r.id ? "Stop using" : "Use"}</button>
        <button type="button" className="btn ghost small" disabled={busy} onClick={()=>void apply({kind:"remove",id:r.id})}>Remove</button>
      </div>;
    })}
    {!refs.length && !message && <p className="api-note">No saved credentials in this workspace</p>}
    <p className="api-note" role="status">{message}</p>
  </section>;
}

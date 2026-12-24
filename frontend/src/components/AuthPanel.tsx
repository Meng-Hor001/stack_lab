import type { ReactNode } from "react";
import type { Auth } from "../domain/requests";
import { Icon } from "./Icon";
import { Select } from "./Select";

const names = { basic:"Basic authentication", bearer:"Bearer token", key:"API key" };

export function AuthPanel({ origin, auth, setAuth, credential, reference, cleared, clear, review, children }: {
  origin:string; auth:Auth|null; setAuth:(auth:Auth|null)=>void; credential:string;
  /** Name of an OAuth credential. Its token is never shown here. */
  reference?:string;
  cleared:boolean; clear:()=>void; review?:()=>void; children?:ReactNode;
}) {
  if (reference) return <div className="api-card" data-tone="mint">
    <Icon name="check" size={18}/>
    <div><strong>OAuth 2.0, Bearer</strong><code>Authorization: Bearer ••••••••</code>
      <span>Credential reference: {reference}</span><button type="button" className="btn" onClick={clear}>Clear credential</button></div>
  </div>;
  const ready = !!credential || !!auth?.secret;
  return <>
    <h3>Authorization</h3>
    {ready ? <div className="api-card"><Icon name="check" size={18}/>
        <div><strong>{credential ? "Saved credential: " + credential.slice(0,8) : names[auth!.kind]}</strong><span>Scope: this request, {origin}</span></div>
        <button type="button" className="btn small" onClick={clear}>Clear</button></div> :
      cleared && !auth && <div className="api-card"><Icon name="info" size={18}/>
        <div><strong>No credential</strong><span>The inherited credential and recent logs were cleared</span></div></div>}
    {!credential && <div className="api-auth">
      <label className="field">Type<Select aria-label="Authentication mode" value={auth?.kind ?? "none"} disabled={!origin}
        onChange={e => setAuth(e.target.value === "none" ? null : {
          kind:e.target.value as Auth["kind"], origin, name:e.target.value === "key" ? "X-API-Key" : "", secret:"",
        })}>
        <option value="none">No authorization</option><option value="basic">Basic</option>
        <option value="bearer">Bearer token</option><option value="key">API key</option>
      </Select></label>
      {auth && auth.kind !== "bearer" && <label className="field">{auth.kind === "basic" ? "Username" : "Header name"}
        <input aria-label="Username or API key header" autoComplete="off" value={auth.name}
          onChange={e => setAuth({...auth,name:e.target.value})}/></label>}
      {auth && <label className="field">{auth.kind === "basic" ? "Password" : auth.kind === "key" ? "Key" : "Token"}
        <input type="password" autoComplete="new-password" aria-label="Secret" placeholder="Value or {{token}}"
          value={auth.secret} onChange={e => setAuth({...auth,secret:e.target.value})}/></label>}
    </div>}
    {!origin && <p className="api-note">Enter a valid URL first.</p>}
    {children}
    {review && <button type="button" className="link" onClick={review}>Send to another server</button>}
  </>;
}

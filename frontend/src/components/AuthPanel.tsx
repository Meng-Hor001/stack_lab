import type { ReactNode } from "react";
import type { Auth } from "../domain/requests";
import { Icon } from "./Icon";
import { SecretInput } from "./SecretInput";
import { Select } from "./Select";

export type SignInKind = "oauth" | "jwt";

export function AuthPanel({ origin, auth, setAuth, credential, reference, cleared, clear, review, children, kind, pickKind, signIn, expires }: {
  origin:string; auth:Auth|null; setAuth:(auth:Auth|null)=>void; credential:string;
  /** Name of an OAuth credential. Its token is never shown here. */
  reference?:string;
  /** A sign-in that makes a token. Its form is `signIn`. */
  kind?:SignInKind; pickKind:(kind?:SignInKind)=>void; signIn?:ReactNode; expires?:number;
  cleared:boolean; clear:()=>void; review?:()=>void; children?:ReactNode;
}) {
  if (reference) return <div className="api-card" data-tone="mint">
    <Icon name="check" size={18}/>
    <div><strong>OAuth 2.0, Bearer</strong><code>Authorization: Bearer ••••••••</code>
      <span>{expires ? "Works until " + new Date(expires).toTimeString().slice(0,5) + ". Kept only while this tab is open." : "Credential reference: " + reference}</span><button type="button" className="btn" onClick={clear}>Clear credential</button></div>
  </div>;
  // Typed values are visible in the form. Only what the form cannot show gets a card.
  const ready = !!credential || kind === "jwt" && !!auth?.secret;
  return <>
    <h3>Authorization</h3>
    {ready ? <div className="api-card"><Icon name="check" size={18}/>
        <div><strong>{credential ? "Saved credential: " + credential.slice(0,8) : "JWT token"}</strong><span>Scope: this request, {origin}</span></div>
        <button type="button" className="btn small" onClick={clear}>Clear</button></div> :
      cleared && !auth && <div className="api-card"><Icon name="info" size={18}/>
        <div><strong>No credential</strong><span>The inherited credential and recent logs were cleared</span></div></div>}
    {!credential && <div className="api-auth">
      <label className="field">Type<Select aria-label="Authentication mode" value={kind ?? auth?.kind ?? "none"} disabled={!origin}
        onChange={e => {
          const next = e.target.value, made = next === "oauth" || next === "jwt";
          pickKind(made ? next : undefined);
          setAuth(made || next === "none" ? null : {kind:next as Auth["kind"], origin, name:next === "key" ? "X-API-Key" : "", secret:""});
        }}>
        <option value="none">No authorization</option><option value="basic">Basic</option>
        <option value="bearer">Bearer token</option><option value="key">API key</option>
        <option value="oauth">OAuth 2.0</option><option value="jwt">JWT</option>
      </Select></label>
      {!kind && auth && auth.kind !== "bearer" && <label className="field">{auth.kind === "basic" ? "Username" : "Header name"}
        <input aria-label="Username or API key header" autoComplete="off" value={auth.name}
          onChange={e => setAuth({...auth,name:e.target.value})}/></label>}
      {!kind && auth && <label className="field">{auth.kind === "basic" ? "Password" : auth.kind === "key" ? "Key" : "Token"}
        <SecretInput aria-label="Secret"
          value={auth.secret} onChange={e => setAuth({...auth,secret:e.target.value})}/></label>}
    </div>}
    {!credential && origin && signIn}
    {!origin && <p className="api-note">Enter a valid URL first.</p>}
    {children}
    {review && <button type="button" className="link" onClick={review}>Send to another server</button>}
  </>;
}

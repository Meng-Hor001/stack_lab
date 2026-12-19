import { useEffect, useRef, useState } from "react";
import { defaults, issue, type Grant, type Token } from "../demo/oauth";
import { rpcAddress } from "../demo/grpc";
import { demo } from "../inventory";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";

export type OAuthState = { grant:Grant; token?:Token; problem?:"denied"|"rejected" };

function Text({ label, value, change, mono = true }: { label:string; value:string; change?:(value:string)=>void; mono?:boolean }) {
  return <label className="field">{label}<input className={mono ? "mono" : ""} value={value} spellCheck={false} autoComplete="off"
    readOnly={!change} onChange={e => change?.(e.target.value)}/></label>;
}

/** Simulated sign-in. Only a credential reference leaves this page, never a token. */
export function OAuthPage({ state, update, apply, back }: {
  state:OAuthState; update:(next:OAuthState)=>void; apply:(to:"HTTP"|"gRPC", token:Token)=>void; back:(to:"HTTP"|"gRPC")=>void;
}) {
  const { grant, token, problem } = state;
  const [form,edit] = useState(defaults);
  const [consent,ask] = useState(false);
  const [pending,wait] = useState(false);
  const timer = useRef(0);
  const [,tick] = useState(0);
  useEffect(() => {
    const clock = window.setInterval(() => tick(n => n + 1), 5000);
    return () => { window.clearInterval(clock); window.clearTimeout(timer.current); };
  },[]);
  const set = (name:keyof typeof defaults) => (value:string) => edit(old => ({...old,[name]:value}));
  const expired = !!token && token.until <= Date.now();
  const usable = !!token && !expired;
  function choose(next:Grant) {
    window.clearTimeout(timer.current);
    wait(false);
    if (next !== grant) update({grant:next});
  }
  function request() {
    wait(true);
    update({grant});
    timer.current = window.setTimeout(() => {
      wait(false);
      try { update({grant,token:issue("client",form.service)}); }
      catch { update({grant,problem:"rejected"}); }
    },900);
  }
  const status = pending ? ["Requesting token","muted"] : expired ? ["Expired","amber"] : token ? ["Ready","mint"] :
    problem ? ["Token unavailable","danger"] : ["Awaiting authorization","muted"];
  return <>
    <div className="page-head"><h1>OAuth 2.0</h1><small>Credential scope: this device</small><div className="spacer"/>
      <button className="btn" onClick={() => back("HTTP")}>Back to HTTP</button><button className="btn" onClick={() => back("gRPC")}>Back to gRPC</button></div>
    <div className="oauth-page">
      <form onSubmit={e => { e.preventDefault(); if (grant === "code") ask(true); else request(); }}>
        {!demo && <div className="banner banner-amber"><Icon name="info" size={18}/><div><strong>OAuth 2.0 sign-in is not available yet</strong>
          Paste a token under Auth in an HTTP request. Open the demo to preview this flow.</div></div>}
        <span className="oauth-label">Grant type</span>
        <div className="api-modes" role="group" aria-label="Grant type">
          <button type="button" aria-pressed={grant === "code"} onClick={() => choose("code")}>Authorization Code with PKCE</button>
          <button type="button" aria-pressed={grant === "client"} onClick={() => choose("client")}>Client Credentials</button>
        </div>
        <h2>{grant === "code" ? "Desktop application" : "Service application"}</h2>
        <p>{grant === "code" ? "Sign in and approve access in your system browser." : "An access token authenticates the client application."}</p>
        <fieldset disabled={!demo || pending} className="oauth-fields" data-grant={grant}>
          <Text label="Issuer" value={form.issuer} change={set("issuer")}/>
          {grant === "code" && <Text label="Authorization endpoint" value={form.authorize} change={set("authorize")}/>}
          <Text label="Token endpoint" value={form.token} change={set("token")}/>
          {grant === "code" ? <><Text label="Redirect URI" value={form.redirect} change={set("redirect")}/>
            <Text label="Code challenge method" value={form.challenge}/>
            <Text label="Client ID" value={form.desktop} change={set("desktop")}/></> : <>
            <Text label="Client ID" value={form.service} change={set("service")}/>
            <Text label="Client secret" value="Reference: StackLab development vault" mono={false}/></>}
          <Text label="Scope" value={form.scope} change={set("scope")}/>
        </fieldset>
        {problem === "denied" && <div className="banner banner-danger" role="alert"><Icon name="info" size={18}/><div><strong>Authorization denied</strong>No token was acquired. Open the browser again to retry.</div></div>}
        {problem === "rejected" && <div className="banner banner-danger" role="alert"><Icon name="info" size={18}/><div><strong>Client authentication failed</strong>Check the configured development vault reference and try again.</div></div>}
        {expired && <div className="banner banner-amber" role="status"><Icon name="info" size={18}/><div><strong>Access token expired</strong>Get a fresh token before sending an authenticated request.</div></div>}
        <div className="oauth-actions">
          <button className="btn primary" disabled={!demo || pending}>{grant === "code" ? "Authorize in browser" : pending ? "Requesting…" : "Request token"}</button>
          {pending && <button type="button" className="btn" onClick={() => { window.clearTimeout(timer.current); wait(false); }}>Cancel</button>}
        </div>
        <small>{grant === "code" ? "PKCE with the system browser and a loopback callback" : "The secret stays in the vault"}</small>
      </form>
      <aside>
        <section>
          <h3>Access token</h3>
          <span className="dot" role="status" data-tone={status[1]}>{status[0]}</span>
          {token ? <dl>{[["Type","Bearer"],["Token","••••••••••••"],["Expires in",expired ? "Expired" : token.lifetime],["Reference",token.reference]].map(([name,value]) =>
            <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl> :
            <p>{pending ? "Request in progress" : "Token details and request binding appear after authorization."}</p>}
        </section>
        <section>
          <h3>Apply to request</h3>
          <p>Match the credential to a reviewed test endpoint.</p>
          {([["HTTP","api.stacklab.test"],["gRPC",rpcAddress]] as const).map(([kind,host]) => <div key={kind} className="oauth-target">
            <div><strong>{kind}</strong><code>{host}</code></div>
            <button className={usable ? "btn primary" : "btn"} disabled={!usable} aria-label={"Apply to " + kind} onClick={() => usable && apply(kind,token!)}>Apply</button></div>)}
          <small>Requests and history show a credential reference.</small>
        </section>
      </aside>
    </div>
    <ConfirmDialog open={consent} title="Allow StackLab Desktop" description={new URL(defaults.issuer).host + ", simulated consent screen"}
      facts={[["Account","qa-user@stacklab.test"],["Access","Read order details"]]} confirm="Allow" cancel="Deny"
      onClose={() => { ask(false); update({grant,problem:"denied"}); }} onConfirm={() => { ask(false); update({grant,token:issue("code",form.desktop)}); }}>
      <small className="sheet-note">Returns to StackLab on the loopback callback</small>
    </ConfirmDialog>
  </>;
}

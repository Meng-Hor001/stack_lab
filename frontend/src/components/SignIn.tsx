import { useEffect, useRef, useState } from "react";
import { cancelRequest, sendRequest } from "../inventory";
import { beginCode, bearer, exchange, oauthOrigin, session, tokenRequest, type Session } from "../domain/oauthClient";
import { jwtAlgorithms, signJwt, type JwtAlgorithm } from "../domain/jwt";
import { commandError } from "../ipc/errors";
import type { Reply } from "../domain/requests";
import { SecretInput } from "./SecretInput";
import { Select } from "./Select";

/** What is typed in the sign-in forms. It stays in memory while the request is open. */
export type SignInDraft = {
  grant: "client" | "code"; token: string; client: string; secret: string; scope: string; authorize: string; redirect: string;
  algorithm: JwtAlgorithm; key: string; payload: string;
  flow?: Awaited<ReturnType<typeof beginCode>>;
};
export const emptySignIn: SignInDraft = { grant: "client", token: "", client: "", secret: "", scope: "", authorize: "", redirect: "http://127.0.0.1:8765/callback",
  algorithm: "HS256", key: "", payload: '{\n  "sub": "user-1"\n}' };
type Props = { draft: SignInDraft; edit: (next: SignInDraft) => void; fill: (text: string) => string };

/** The reason a token server gives, without anything else from its answer. */
function refusal(reply: Reply) {
  let code = "";
  try { const { error } = JSON.parse(reply.body); if (/^[a-z_]{1,40}$/.test(error)) code = ", " + error; } catch { /* Not JSON. */ }
  return "The token server answered " + reply.status + code + ".";
}

export function OAuthForm({ draft, edit, fill, origin, apply }: Props & { origin: string; apply: (token: Session) => void }) {
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [returned, paste] = useState("");
  const [copied, tell] = useState(false);
  const current = useRef("");
  function stop() {
    if (current.current) void cancelRequest(current.current).catch(() => {});
    current.current = "";
    wait(false);
  }
  useEffect(() => stop, []);
  const { grant, flow } = draft;
  const set = (name: "token" | "client" | "secret" | "scope" | "authorize" | "redirect") => ({
    value: draft[name], autoComplete: "off", spellCheck: false, onChange: (e: { target: { value: string } }) => edit({ ...draft, [name]: e.target.value }) });
  const read = (name: "token" | "client" | "scope" | "authorize" | "redirect") => fill(draft[name]).trim();
  async function next() {
    if (busy) return;
    fail("");
    const id = crypto.randomUUID();
    current.current = id;
    wait(true);
    try {
      oauthOrigin(origin);
      if (grant === "code" && !flow) {
        const started = await beginCode(read("authorize"), read("token"), read("client"), read("redirect"), read("scope"));
        if (current.current === id) edit({ ...draft, flow: started });
        return;
      }
      const request = { ...(flow ? exchange(flow, returned.trim()) : tokenRequest(read("token"), read("client"), fill(draft.secret), read("scope"))), id };
      const started = Date.now();
      const reply = await sendRequest(request);
      if (current.current !== id) return;
      if (reply.status !== 200) throw Error(refusal(reply));
      const token = flow ? session(reply, started, flow.endpoint, flow.client) : bearer(reply, started);
      edit({ ...draft, flow: undefined });
      apply(token);
    } catch (e) { if (current.current === id) fail(commandError(e).message); }
    finally { if (current.current === id) { current.current = ""; wait(false); } }
  }
  return <div className="sign-in">
    <label className="field">Grant type<Select aria-label="Grant type" value={grant} disabled={busy}
      onChange={e => { fail(""); edit({ ...draft, flow: undefined, grant: e.target.value as SignInDraft["grant"] }); }}>
      <option value="client">Client credentials</option><option value="code">Authorization code with PKCE</option></Select></label>
    {flow ? <>
      <label className="field" data-wide="true">1. Open this link in your browser and sign in
        <span className="sign-in-link"><input className="mono" readOnly aria-label="Sign-in link" value={flow.url} onFocus={e => e.target.select()}/>
          <button type="button" className="btn" onClick={() => void navigator.clipboard?.writeText(flow.url).then(() => tell(true), () => {})}>{copied ? "Copied" : "Copy"}</button></span></label>
      <label className="field" data-wide="true">2. Paste the full address your browser ends on
        <input type="password" autoComplete="off" aria-label="Redirected address" value={returned} onChange={e => paste(e.target.value)}/></label>
      <p className="api-note" data-wide="true">The last page may fail to load. That is normal. The link works for ten minutes.</p>
    </> : <>
      {grant === "code" && <label className="field">Sign-in URL<input className="mono" placeholder="https://auth.example.com/authorize" {...set("authorize")}/></label>}
      <label className="field">Token URL<input className="mono" placeholder="https://auth.example.com/token" {...set("token")}/></label>
      <label className="field">Client ID<input className="mono" {...set("client")}/></label>
      {grant === "client" ? <label className="field">Client secret<SecretInput {...set("secret")}/></label> :
        <label className="field">Redirect URL<input className="mono" {...set("redirect")}/></label>}
      <label className="field">Scope, optional<input className="mono" placeholder="read write" {...set("scope")}/></label>
    </>}
    {error && <p className="api-note" role="alert" data-tone="amber" data-wide="true">{error}</p>}
    <div data-wide="true">
      <button type="button" className="btn primary" disabled={busy || (flow ? !returned.trim() : !draft.token.trim() || !draft.client.trim() || (grant === "client" ? !draft.secret : !draft.authorize.trim() || !draft.redirect.trim()))}
        onClick={() => void next()}>{busy ? "Getting token…" : grant === "code" && !flow ? "Create sign-in link" : "Get token"}</button>
      {busy ? <button type="button" className="btn" onClick={stop}>Cancel</button> :
        flow && <button type="button" className="btn" onClick={() => { fail(""); paste(""); tell(false); edit({ ...draft, flow: undefined }); }}>Start again</button>}
    </div>
  </div>;
}

export function JwtForm({ draft, edit, fill, made, apply }: Props & { made: boolean; apply: (token: string) => void }) {
  const [error, fail] = useState("");
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  async function sign() {
    fail("");
    try { const token = await signJwt(draft.algorithm, fill(draft.key), fill(draft.payload)); if (live.current) apply(token); }
    catch (e) { if (live.current) fail((e as Error).message); }
  }
  return <div className="sign-in">
    <label className="field">Algorithm<Select aria-label="Algorithm" value={draft.algorithm} onChange={e => edit({ ...draft, algorithm: e.target.value as JwtAlgorithm })}>
      {jwtAlgorithms.map(name => <option key={name}>{name}</option>)}</Select></label>
    <label className="field">Secret<SecretInput value={draft.key} onChange={e => edit({ ...draft, key: e.target.value })}/></label>
    <label className="field" data-wide="true">Payload<textarea className="mono" rows={5} spellCheck={false} value={draft.payload} onChange={e => edit({ ...draft, payload: e.target.value })}/></label>
    <p className="api-note" data-wide="true">The token is signed on this device and works for one hour, unless the payload has its own exp.</p>
    {error && <p className="api-note" role="alert" data-tone="amber" data-wide="true">{error}</p>}
    <div data-wide="true"><button type="button" className={made ? "btn" : "btn primary"} disabled={!draft.key} onClick={() => void sign()}>{made ? "Create a new token" : "Create token"}</button></div>
  </div>;
}

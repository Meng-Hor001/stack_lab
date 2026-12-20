import { originOf, type Draft, type Reply } from "./requests.ts";

export function oauthOrigin(url:string) {
  const origin = originOf(url);
  if (!origin || /[\\\s#]/.test(url) || !(origin.startsWith("https://") ||
    ["localhost","127.0.0.1","[::1]"].includes(new URL(origin).hostname)))
    throw Error("Use HTTPS or a loopback URL without embedded credentials.");
  return origin;
}

export function tokenRequest(url:string, client:string, secret:string, scope:string):Draft {
  const encode = (value:string) => new URLSearchParams([["",value]]).toString().slice(1);
  if (!client || !secret) throw Error("Enter the client ID and secret.");
  const body = new URLSearchParams({grant_type:"client_credentials"});
  if (scope.trim()) body.set("scope",scope.trim());
  return {url,id:crypto.randomUUID(),method:"POST",params:[],format:"raw",body:body.toString(),
    headers:[["Accept","application/json"],["Content-Type","application/x-www-form-urlencoded"]],
    auth:{kind:"basic",origin:oauthOrigin(url),name:encode(client),secret:encode(secret)}};
}

export function bearer(reply:Reply,started:number) {
  if (reply.status !== 200 || reply.binary || reply.truncated) throw Error("Token request failed.");
  const data = JSON.parse(reply.body);
  if (typeof data?.access_token !== "string" || !/^[a-zA-Z0-9._~+/-]+=*$/.test(data.access_token)
    || data.access_token.length>8192 || String(data.token_type).toLowerCase()!=="bearer")
    throw Error("Expected a bearer token.");
  const seconds = Number(data.expires_in ?? 3600);
  if (!Number.isSafeInteger(seconds) || seconds<=0) throw Error("Invalid token lifetime.");
  return {secret:data.access_token as string,until:started+Math.min(86400,seconds)*1000};
}

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
}

export async function beginCode(authorize:string, endpoint:string, client:string, redirect:string, scope:string) {
  for (const url of [authorize,endpoint,redirect]) oauthOrigin(url);
  const target = new URL(authorize);
  const callback = new URL(redirect);
  if (!client || callback.search || !["localhost","127.0.0.1","[::1]"].includes(callback.hostname))
    throw Error("Use a registered loopback callback without a query.");
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier))));
  for (const [key,value] of Object.entries({response_type:"code",client_id:client,redirect_uri:redirect,
    code_challenge_method:"S256",code_challenge:challenge,state,scope})) {
    target.searchParams.set(key,value);
  }
  return {url:target.href,endpoint,client,redirect,verifier,state,expires:Date.now()+600000};
}

function grant(endpoint:string, fields:Record<string,string>):Draft {
  oauthOrigin(endpoint);
  return {id:crypto.randomUUID(),url:endpoint,method:"POST",params:[],auth:null,format:"raw",
    headers:[["Content-Type","application/x-www-form-urlencoded"],["Accept","application/json"]],
    body:new URLSearchParams(fields).toString()};
}

export function exchange(flow:Awaited<ReturnType<typeof beginCode>>, returned:string) {
  oauthOrigin(returned);
  const url = new URL(returned);
  const params = new URLSearchParams(url.search);
  const code = params.get("code");
  url.search = "";
  if (Date.now() >= flow.expires || url.href !== new URL(flow.redirect).href || params.has("error") ||
      !code || params.getAll("code").length !== 1 || params.getAll("state").length !== 1 ||
      params.get("state") !== flow.state) throw Error("Invalid or expired callback.");
  return grant(flow.endpoint,{grant_type:"authorization_code",client_id:flow.client,code,
    redirect_uri:flow.redirect,code_verifier:flow.verifier});
}

export type Session = ReturnType<typeof bearer> & {renew?:Draft};
export function session(reply:Reply, started:number, endpoint:string, client:string, previous?:Draft):Session {
  const token = bearer(reply,started);
  const refresh = JSON.parse(reply.body).refresh_token;
  if (refresh === undefined) return {...token,renew:previous};
  if (typeof refresh !== "string" || !refresh || refresh.length > 8192) throw Error("Invalid refresh token.");
  return {...token,renew:grant(endpoint,{grant_type:"refresh_token",client_id:client,refresh_token:refresh})};
}

// Renew before sending the API request. Never replay a write after a 401.
export async function renewSession(token:Session, id:string, send:(request:Draft)=>Promise<Reply>,
  active:()=>boolean):Promise<Session | undefined> {
  if (!active()) return;
  const started = Date.now();
  if (started < token.until) return token;
  const grant = token.renew;
  if (!grant) throw Error("OAuth token expired. Request another token.");
  try {
    const response = await send({...grant,id});
    if (!active()) return;
    const client = new URLSearchParams(grant.body).get("client_id");
    if (!client) throw Error();
    const next = session(response,started,grant.url,client,grant);
    if (next.until <= Date.now()) throw Error();
    return next;
  } catch {
    throw Error("OAuth renewal failed. Sign in again.");
  }
}

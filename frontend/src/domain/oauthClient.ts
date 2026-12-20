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

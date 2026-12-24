import type { Link } from "./serviceLink.ts";
export const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type Method = typeof methods[number];
export type Pair = [string, string];
export type Auth = { kind: "basic" | "bearer" | "key"; name: string; secret: string; origin: string };
export type Draft = {
  link?: Link;
  id: string; method: Method; url: string; params: Pair[]; headers: Pair[];
  format: "none" | "raw" | "json"; body: string; auth: Auth | null;
};
/** Milliseconds per step. `tls` is null without HTTPS. */
export type Timing = { lookup:number; connect:number; tls:number|null; wait:number; download:number };
export type Reply = {
  timing?:Timing|null;
  start?:number; end?:number;
  url: string; status: number; ms: number; headers: Pair[]; body: string;
  truncated: boolean; binary: boolean; bytes: number;
};
export type Entry = { time: string; method: Method; origin: string; status: number };

export function originOf(address: string) {
  try {
    const url = new URL(address);
    if (url.username || url.password || url.hash || !["http:", "https:"].includes(url.protocol)) return "";
    return url.origin;
  } catch { return ""; }
}

export function prepare(draft: Draft): Draft {
  const origin = originOf(draft.url);
  if (!origin || /[\\#\s]/.test(draft.url)) throw Error("Enter an HTTP or HTTPS URL without credentials, fragments or spaces.");
  if (draft.auth && (!draft.auth.secret || draft.auth.origin !== origin))
    throw Error("Review authentication for this origin.");
  if (draft.format === "json") {
    try { JSON.parse(draft.body); } catch { throw Error("Invalid JSON. Check the request body."); }
  }
  function pairs(rows: Pair[]): Pair[] {
    return rows.filter(([k, v]) => k || v).map(([k, v]) => {
      if (!k.trim()) throw Error("Each parameter and header needs a name.");
      return [k.trim(), v];
    });
  }
  return { ...draft, params: pairs(draft.params), headers: pairs(draft.headers),
    body: draft.format === "none" ? "" : draft.body };
}

export function historyEntry(method: Method, result: Reply): Entry {
  return { method, origin: originOf(result.url), status: result.status, time: new Date().toTimeString().slice(0, 8) };
}

// Literal search, capped to keep large responses responsive.
export function findOffsets(text: string, query: string) {
  const offsets: number[] = [];
  if (!query) return offsets;
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  for (const match of text.matchAll(pattern)) {
    offsets.push(match.index);
    if (offsets.length === 1001) break;
  }
  return offsets;
}

/** `path` is a template such as /orders/:id. It stays in memory and is never sent to desktop history. */
export type HistoryEntry = Omit<Entry,"time"> & {start:number;ms:number;container?:string|null;path?:string};
export type SavedEvents = {container:string; engine:import("./runtimes").Profile;events:import("./containers").HistoryEntry[]};
export type HistoryAction = ({kind:"events"} & SavedEvents) | {kind:"list"|"clear"} | {kind:"enable";enabled:boolean} | {kind:"append";entry:HistoryEntry};

export type Credential = {id:string; origin:string; binding:Omit<Link,"generation">|null};
export type CredentialAction = {kind:"list"} | {kind:"remove";id:string} | {kind:"save";auth:Auth;link?:Link};

// Match an explicit log field only. An ID elsewhere in a message is insufficient.
export function matchesRequestId(line:string,id?:string) {
  if (!id) return false;
  return Array.from(line.matchAll(/(?:^|[\s,{])"?(?:x-request-id)"?\s*[:=]\s*"?([a-f0-9-]+)"?(?=$|[\s,}])/gi))
    .some(match=>match[1]===id);
}

const reasons: Record<number,string> = {200:"OK",201:"Created",202:"Accepted",204:"No Content",206:"Partial Content",
  301:"Moved Permanently",302:"Found",303:"See Other",304:"Not Modified",307:"Temporary Redirect",308:"Permanent Redirect",
  400:"Bad Request",401:"Unauthorized",403:"Forbidden",404:"Not Found",405:"Method Not Allowed",406:"Not Acceptable",
  409:"Conflict",410:"Gone",413:"Content Too Large",415:"Unsupported Media Type",422:"Unprocessable Content",
  429:"Too Many Requests",500:"Internal Server Error",501:"Not Implemented",502:"Bad Gateway",503:"Service Unavailable",504:"Gateway Timeout"};
export const statusText = (code:number) => reasons[code] ? code + " " + reasons[code] : String(code);
export const statusTone = (code:number) => code >= 500 ? "danger" : code >= 400 ? "amber" : "mint";

// {name} is a path parameter. {{name}} belongs to the active environment and is left alone.
const slot = /\{\{[^{}]*\}\}|\{([A-Za-z_][\w.-]{0,63})\}/g;
export function pathNames(url:string) {
  const path = url.split(/[?#]/)[0];
  return [...new Set(Array.from(path.matchAll(slot), m => m[1]).filter((name):name is string => !!name))];
}
export const pathValue = (value = "") => /^[\w.~-]{1,128}$/.test(value) && value !== "." && value !== "..";
export function fillPath(url:string, values:Record<string,string>) {
  const end = url.search(/[?#]/);
  const path = end < 0 ? url : url.slice(0,end);
  return path.replace(slot, (all,name?:string) => name && pathValue(values[name]) ? values[name] : all) + url.slice(path.length);
}
/** Path shape without its values, for example /orders/:order_id. */
export function pathShape(url:string) {
  try { return new URL(url.replace(slot, (all,name?:string) => name ? ":" + name : all)).pathname; }
  catch { return ""; }
}

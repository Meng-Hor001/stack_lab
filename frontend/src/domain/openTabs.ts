import { emptyLibrary, included, reviewTemplate, validate, type Template } from "./apiLibrary.ts";
import { toPointer } from "./responseTests.ts";
import { methods, secretHeader, splitAddress, type Auth, type Pair, type Reply } from "./requests.ts";

/** An open request tab. `auth`, `reply` and `generation` stay in memory and are never written to disk. */
export type OpenTab = {
  savedId?:string; group?:string; name?:string; graphql?:boolean; active?:boolean; dirty?:boolean;
  /** Something was left out on disk, so this must not replace the saved request by itself. */
  cut?:boolean;
  template:Template;
  /** Where the request went when it was kept. Another destination needs a new review. */
  origin:string;
  values:Record<string,string>;
  /** ID of a credential in the OS store. The secret itself stays there. */
  credential?:string;
  auth?:Auth|null; reply?:Reply; sent?:string; generation?:string;
};
const names = "authorization|proxy[-_.]?authorization|cookie|set[-_.]?cookie|password|passwd|secret|client[-_.]?secret|token|access[-_.]?token|refresh[-_.]?token|auth[-_.]?token|x[-_.]?auth[-_.]?token|x[-_.]?access[-_.]?token|api[-_.]?key|x[-_.]?api[-_.]?key|private[-_.]?key";
const sensitive = new RegExp("^(?:" + names + ")$","i");
const variable = /^(?:(?:bearer|basic)\s+)?\{\{[^{}]+\}\}$/i;
const hidden = (key:string, value:string) => (sensitive.test(key.trim()) || secretHeader.test(key.trim())) && !!value.trim() && !variable.test(value.trim());
// Bodies are often incomplete while someone types, so this works on text instead of parsed JSON.
const jsonField = new RegExp('("(?:' + names + ')"\\s*:\\s*)("(?:[^"\\\\]|\\\\.)*"?|[^\\s,}\\]]+)',"gi");
const formField = new RegExp("((?:^|[&\\n])(?:" + names + ")=)([^&\\n]*)","gi");
const blank = (all:string, start:string, value:string) =>
  variable.test(value.replace(/^"|"$/g,"")) ? all : start + (start.endsWith("=") ? "" : '""');

const safeUrl = (url:string) => (url.includes("@") ? splitAddress(url).url : url)
    .replace(/([?&])([^=&#]+)=([^&#]*)/g,(all,mark:string,key:string,value:string) => hidden(key,value) ? mark + key + "=" : all);
export const safeBody = (body:string) => body.replace(jsonField,blank).replace(formField,blank);

/** A copy without credential values. Names and {{variables}} stay, so the request is easy to complete. */
export function withoutSecrets(template:Template):Template {
  const clear = (rows:Pair[]) => rows.map(([key,value]):Pair => [key,hidden(key,value) ? "" : value]);
  // An emptied credential header is switched off, otherwise it would be sent without a value.
  const off = template.headers.flatMap(([key,value],i) => hidden(key,value) ? [i] : []);
  const disabledHeaders = [...new Set([...(template.disabledHeaders ?? []),...off])].sort((a,b) => a - b);
  const url = safeUrl(template.url);
  const checks = template.checks && template.checks.pointer.split("/").some(key => sensitive.test(key)) ? {...template.checks,expected:""} : template.checks;
  const tests = template.tests?.map(test => (test.from === "json" ? toPointer(test.path).split("/") : [test.path]).some(key => hidden(key,test.value)) ? {...test,value:""} : test);
  const copy:Template = {...template,url,checks,...(tests ? {tests} : {}),params:clear(template.params),headers:clear(template.headers),
    disabledHeaders:disabledHeaders.length ? disabledHeaders : undefined,
    ...(template.form ? {form:clear(template.form)} : {}),
    body:safeBody(template.body)};
  // The library's own review has the last word on what may reach the disk.
  try { reviewTemplate({...copy,headers:copy.headers.filter(([key]) => !secretHeader.test(key.trim()))}); return copy; }
  catch { return {...copy,body:""}; }
}

const untouched = (tab:OpenTab) => !tab.savedId && !tab.dirty && !tab.template.url && !tab.template.body;
const large = 100_000, most = 50;

export function writeTabs(tabs:OpenTab[]) {
  const rows = tabs.filter(tab => !untouched(tab)).slice(-most).map(({savedId,group,name,graphql,active,dirty,cut,template,origin,values,credential}) => {
    const clean = withoutSecrets(template);
    return {savedId,group,name,graphql,active,dirty,cut:!!cut || JSON.stringify(clean) !== JSON.stringify(template),origin,values,credential,template:clean};
  });
  const data = JSON.stringify({version:1,tabs:rows});
  if (data.length < 1_500_000) return data;
  return JSON.stringify({version:1,tabs:rows.map(row => row.template.body.length > large ? {...row,cut:true,template:{...row.template,body:""}} : row)});
}

/** Skips a damaged tab instead of losing all of them. */
export function readTabs(data:string | null | undefined):OpenTab[] {
  let rows:unknown;
  try { rows = JSON.parse(data ?? "")?.tabs; } catch { return []; }
  if (!Array.isArray(rows)) return [];
  return rows.slice(-most).flatMap((row:OpenTab):OpenTab[] => {
    try {
      const {template} = row;
      if (!methods.includes(template.method)) return [];
      validate({...emptyLibrary(),groups:[{id:"g",name:"g",parent:""}],requests:[{...template,id:"r",name:"r",group:"g",
        disabledHeaders:undefined,headers:included(template.headers).filter(([key]) => !secretHeader.test(key.trim()))}]});
      const off = template.disabledHeaders;
      if (off !== undefined && !(Array.isArray(off) && off.every(i => Number.isInteger(i) && i >= 0 && i < template.headers.length))) return [];
      const text = (value:unknown) => typeof value === "string" ? value.slice(0,256) : undefined;
      const values = Object.fromEntries(Object.entries(row.values ?? {}).filter(([,value]) => typeof value === "string"));
      return [{savedId:text(row.savedId),group:text(row.group),name:text(row.name),credential:text(row.credential),origin:text(row.origin) ?? "",
        graphql:row.graphql === true,active:row.active === true,dirty:row.dirty === true,cut:row.cut !== false,template,values}];
    } catch { return []; }
  });
}

/** A request as it was sent, for reopening it from History. It never holds a secret. */
export type SentRequest = { key:string; path:string; graphql?:boolean; template:Template; origin:string; values:Record<string,string>; credential?:string;
  /** Something was left out and has to be entered again. */
  secrets?:boolean; shortened?:boolean };
export const sentKey = (entry:{start:number;method:string;origin:string}) => [entry.start,entry.method,entry.origin].join(" ");

export function sentRequest(key:string, path:string, tab:OpenTab):SentRequest {
  const template = withoutSecrets(tab.template);
  const shortened = template.body.length > large;
  const secrets = !!tab.auth || JSON.stringify(template) !== JSON.stringify(tab.template);
  return {key,path,graphql:tab.graphql,origin:tab.origin,values:tab.values,credential:tab.credential,secrets,shortened,template:shortened ? {...template,body:""} : template};
}
/** Newest first, like the history list it belongs to. */
export function addSent(rows:SentRequest[], row:SentRequest) {
  const next = [row,...rows.filter(old => old.key !== row.key)].slice(0,100);
  let size = 0;
  return next.filter(item => (size += JSON.stringify(item).length) < 1_000_000);
}
export function readSent(data:string | null | undefined):SentRequest[] {
  let rows:unknown;
  try { rows = JSON.parse(data ?? ""); } catch { return []; }
  if (!Array.isArray(rows)) return [];
  return rows.slice(0,100).flatMap((row:SentRequest):SentRequest[] => {
    const [tab] = readTabs(JSON.stringify({tabs:[row]}));
    return tab && typeof row.key === "string" && typeof row.path === "string" ? [{key:row.key,path:row.path.slice(0,2048),graphql:tab.graphql,
      template:tab.template,origin:tab.origin,values:tab.values,credential:tab.credential,secrets:row.secrets === true,shortened:row.shortened === true}] : [];
  });
}

/** What was typed in Streams and gRPC. Received messages are never kept on disk. */
export type StreamDraft = { url:string; message:string };
export type RpcDraft = { address:string; method:string; message:string; plain:boolean; schema?:{source:string;methods:string[]} };
export type ProtocolDrafts = { stream?:StreamDraft; rpc?:RpcDraft };

export function writeDrafts({stream,rpc}:ProtocolDrafts) {
  // Text that still holds something like a credential after cleaning is left out.
  const body = (text:string) => {
    const clean = safeBody(text);
    try { reviewTemplate({method:"POST",url:"",params:[],headers:[],format:"raw",body:clean}); } catch { return ""; }
    return clean.length > large ? "" : clean;
  };
  return JSON.stringify({stream:stream && {url:safeUrl(stream.url.replace(/^(\s*wss?:\/\/)[^/?#]*@/i,"$1")),message:body(stream.message)},
    rpc:rpc && {...rpc,message:body(rpc.message)}});
}
export function readDrafts(data:string | null | undefined):ProtocolDrafts {
  let saved:{stream?:Record<string,unknown>;rpc?:Record<string,unknown>};
  try { saved = JSON.parse(data ?? "") ?? {}; } catch { return {}; }
  const text = (value:unknown, limit:number) => typeof value === "string" ? value.slice(0,limit) : "";
  const {stream,rpc} = saved, schema = rpc?.schema as RpcDraft["schema"];
  const methods = schema && typeof schema.source === "string" && Array.isArray(schema.methods) ? schema.methods.filter(name => typeof name === "string") : [];
  return {...(stream ? {stream:{url:text(stream.url,4096),message:text(stream.message,65536)}} : {}),
    ...(rpc ? {rpc:{address:text(rpc.address,4096),method:text(rpc.method,4096),message:text(rpc.message,large),plain:rpc.plain === true,
      ...(schema && methods.length ? {schema:{source:schema.source,methods}} : {})}} : {})};
}

import { reviewTemplate, emptyLibrary, limit, validate, type Environment, type Library, type Saved } from "./apiLibrary.ts";
import { methods, type Method, type Pair } from "./requests.ts";

const schema = "https://schema.getpostman.com/json/collection/v2.1.0/collection.json";
type Json = Record<string, unknown>;
function object(value:unknown):Json {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Invalid Postman JSON object.");
  return value as Json;
}
function list(value:unknown):unknown[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw Error("Expected a Postman list.");
  return value;
}
function str(value:unknown):string {
  if (value == null) return "";
  if (typeof value !== "string") throw Error("Expected text in the Postman file.");
  return value;
}
function parse(file:string) {
  if (new TextEncoder().encode(file).length > limit) throw Error("Choose a file up to 4 MiB.");
  return object(JSON.parse(file));
}
function unique(name:string, used:Set<string>) {
  const base = name.trim().slice(0,80) || "Untitled";
  let result = base;
  for (let i=2; used.has(result.toLowerCase()); i++) result = base.slice(0,70) + " (" + i + ")";
  used.add(result.toLowerCase());
  return result;
}
export const fileName = (path:string) => (path.split(/[\\/]/).at(-1) ?? "").slice(0,512);
function pairs(data:unknown) {
  const rows:Pair[] = [], disabled:number[] = [];
  for (const item of list(data)) {
    const f = object(item);
    if (f.disabled === true) disabled.push(rows.length);
    rows.push([str(f.key),str(f.value)]);
  }
  return {rows,disabled};
}

function request(input:unknown, name:string, group:string):Saved {
  const r:Json = typeof input === "string" ? {method:"GET",url:input} : object(input);
  const method = str(r.method).toUpperCase() as Method;
  if (!methods.includes(method)) throw Error("Unsupported HTTP method in " + name);
  const target:Json = typeof r.url === "string" ? {raw:r.url} : object(r.url);
  let url = str(target.raw);
  if (!url && target.host) {
    const host = Array.isArray(target.host) ? target.host.map(str).join(".") : str(target.host);
    const path = Array.isArray(target.path) ? target.path.map(str).join("/") : str(target.path);
    url = (target.protocol ? str(target.protocol)+"://" : "") + host +
      (target.port ? ":"+str(target.port) : "") + (path ? "/"+path : "");
  }
  const query = pairs(target.query);
  if (query.rows.length) url = url.split("?")[0];
  const headers = pairs(r.header);
  const saved:Saved = {id:crypto.randomUUID(),name,group,url,method,headers:headers.rows,
    disabledHeaders:headers.disabled,params:query.rows,disabledParams:query.disabled,body:"",format:"none"};
  if (r.body && !object(r.body).disabled) {
    const body = object(r.body);
    if (body.mode === "raw") {
      saved.body = str(body.raw);
      const options = object(body.options ?? {});
      saved.format = object(options.raw ?? {}).language === "json" ? "json" : "raw";
    } else if (body.mode === "urlencoded") {
      const fields = pairs(body.urlencoded);
      saved.format = "form";
      saved.form = fields.rows;
      saved.disabledForm = fields.disabled;
    } else if (body.mode === "formdata") {
      const rows = list(body.formdata).map(object), text = rows.filter(row => row.type !== "file");
      const fields = pairs(text);
      saved.format = "multipart";
      saved.form = fields.rows;
      saved.disabledForm = fields.disabled;
      saved.files = rows.filter(row => row.type === "file" && row.disabled !== true).flatMap(row =>
        (Array.isArray(row.src) && row.src.length ? row.src : [row.src]).map(src => ({field:str(row.key),name:fileName(typeof src === "string" ? src : "")})));
    } else if (body.mode && body.mode !== "none") {
      throw Error("Unsupported body in " + name + ". Use raw text, JSON or form fields.");
    }
    if (method === "HEAD" && saved.format !== "none") throw Error("Remove the HEAD body in " + name);
  }
  return saved;
}

export function readPostman(file:string) {
  const doc = parse(file);
  const info = object(doc.info);
  if (!str(info.schema).includes("/v2.1.0/") || !Array.isArray(doc.item))
    throw Error("Choose a Postman Collection v2.1 JSON file.");
  const lib = emptyLibrary();
  const root = {id:crypto.randomUUID(),name:str(info.name).trim().slice(0,80),parent:""};
  lib.groups.push(root);
  const folders = new Set<string>();
  function visit(items:unknown[],group:string,path:string,depth:number) {
    if (depth > 24) throw Error("Too many nested Postman folders.");
    const names = new Set<string>();
    for (const entry of items) {
      const item = object(entry);
      const name = str(item.name);
      if (Array.isArray(item.item)) {
        const label = path ? path+" / "+name : name;
        const folder = {id:crypto.randomUUID(),name:unique(label,folders),parent:root.id};
        lib.groups.push(folder);
        visit(item.item,folder.id,folder.name,depth+1);
      } else {
        lib.requests.push(request(item.request,unique(name,names),group));
      }
    }
  }
  visit(doc.item,root.id,"",0);
  return validate(lib);
}

function fields(rows:Pair[],disabled:number[] = []) {
  return rows.map(([key,value],i) => ({key,value,disabled:disabled.includes(i)}));
}
function item(r:Saved) {
  const body = r.format === "multipart" ? {mode:"formdata",formdata:[...fields(r.form ?? [],r.disabledForm).map(row => ({...row,type:"text"})),
    ...(r.files ?? []).map(({field,name}) => ({key:field,type:"file",src:name}))]} : r.format === "form" ? {mode:"urlencoded",urlencoded:fields(r.form ?? [],r.disabledForm)} :
    r.format === "none" ? undefined : {mode:"raw",raw:r.body,options:{raw:{language:r.format === "json" ? "json" : "text"}}};
  let url:string | Json = r.url;
  if (r.params.length) {
    const [base,...rest] = r.url.split("?");
    const query = [...fields([...new URLSearchParams(rest.join("?"))]),...fields(r.params,r.disabledParams)];
    const encode = (s:string) => encodeURIComponent(s).replaceAll("%7B","{").replaceAll("%7D","}");
    const suffix = query.filter(q => !q.disabled).map(q => encode(q.key)+"="+encode(q.value)).join("&");
    const parts = base.match(/^(?:(https?):\/\/)?(\[[^\]]+\]|[^/:]+)(?::([^/]+))?(?:\/(.*))?$/i);
    if (!parts) throw Error("Check the URL in " + r.name + " before export.");
    const [,protocol,host,port,path] = parts;
    url = {raw:base + (suffix ? "?"+suffix : ""),protocol,host:[host],port,path:path?.split("/"),query};
  }
  return {name:r.name,request:{method:r.method,url,header:fields(r.headers,r.disabledHeaders),body}};
}
export function writePostman(lib:Library,id:string) {
  const root = lib.groups.find(g => g.id === id && !g.parent);
  if (!root) throw Error("Select a collection.");
  const requests = (group:string) => lib.requests.filter(r => r.group === group).map(r => {reviewTemplate(r); return item(r);});
  const folders = lib.groups.filter(g => g.parent === id).map(g => ({name:g.name,item:requests(g.id)}));
  return JSON.stringify({info:{name:root.name,schema},item:[...folders,...requests(id)]});
}

export function readEnvironment(file:string):Environment {
  const doc = parse(file);
  if (!Array.isArray(doc.values) || (doc._postman_variable_scope && doc._postman_variable_scope !== "environment"))
    throw Error("Choose a Postman environment JSON file.");
  const variables = doc.values.map(object).filter(v => v.enabled !== false).map(v => {
    const key = str(v.key);
    const secret = v.type === "secret" || /password|token|secret|api[_.-]?key|credential|authorization/i.test(key);
    return {key,secret,value:secret ? "" : str(v.value)};
  });
  const env = {id:crypto.randomUUID(),name:str(doc.name).trim().slice(0,80),variables};
  validate({...emptyLibrary(),environments:[env]});
  return env;
}
export function writeEnvironment(env:Environment) {
  validate({...emptyLibrary(),environments:[env]});
  return JSON.stringify({id:env.id,name:env.name,_postman_variable_scope:"environment",
    values:env.variables.map(v => ({key:v.key,value:v.secret ? "" : v.value,type:v.secret ? "secret" : "default",enabled:true}))});
}

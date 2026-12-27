import {emptyLibrary, limit, reviewTemplate, validate, type Library, type Saved} from "./apiLibrary.ts";
import {fileName} from "./postman.ts";
import {methods,type Method,type Pair} from "./requests.ts";

type RecordData = Record<string,unknown>;
function record(v:unknown):RecordData {
  if (!v || typeof v!=="object" || Array.isArray(v)) throw Error("Invalid Bruno record.");
  return v as RecordData;
}
function list(v:unknown):unknown[] {
  if (v==null) return [];
  if (!Array.isArray(v)) throw Error("Expected a Bruno list.");
  return v;
}
function text(v:unknown) {
  if (v==null) return "";
  if (typeof v!=="string") throw Error("Expected Bruno text.");
  return v;
}
const uid=()=>crypto.randomUUID().replaceAll("-","").slice(0,21);
function pairs(value:unknown,query=false) {
  const rows:Pair[] = [], disabled:number[] = [];
  for (const raw of list(value)) {
    const entry=record(raw);
    if (query && entry.type!==undefined && entry.type!=="query") throw Error("Convert Bruno path parameters to URL templates before importing.");
    if (entry.secret || entry.sensitive) throw Error("Remove secret fields before importing.");
    if (entry.enabled===false) disabled.push(rows.length);
    rows.push([text(entry.name),text(entry.value)]);
  }
  return {rows,disabled:disabled.length ? disabled : undefined};
}

export function readBruno(raw:string) {
  if (new TextEncoder().encode(raw).length>limit) throw Error("Choose a Bruno file up to 4 MiB.");
  const doc=record(JSON.parse(raw));
  if (doc.version!=="1" || !Array.isArray(doc.items)) throw Error("Choose a Bruno v1 collection JSON file.");
  const lib=emptyLibrary();
  const root={id:uid(),parent:"",name:text(doc.name)};
  lib.groups.push(root);
  const skipped=new Set<string>();
  if (doc.environments || doc.root || doc.runtimeVariables) skipped.add("collection settings and environments");
  function visit(items:unknown[],group:string,path:string,depth:number) {
    if (depth>16) throw Error("Too many nested Bruno folders.");
    for (const raw of items) {
      const entry=record(raw);
      if (entry.type==="folder") {
        const folder={id:uid(),parent:root.id,name:path+text(entry.name)};
        lib.groups.push(folder);
        if (entry.root) skipped.add("folder settings");
        visit(list(entry.items),folder.id,folder.name+" / ",depth+1);
        continue;
      }
      if (entry.type!=="http-request") {skipped.add("scripts and non-HTTP items");continue;}
      const req=record(entry.request);
      const method=text(req.method).toUpperCase() as Method;
      const body=record(req.body??{mode:"none"});
      const mode=text(body.mode);
      if (!methods.includes(method) || !["none","text","json","formUrlEncoded","multipartForm"].includes(mode)) {
        skipped.add("unsupported methods or bodies");continue;
      }
      if (entry.examples || req.tests || req.script || req.assert || req.vars || req.auth || entry.settings)
        skipped.add("auth, settings, examples and scripts");
      const headers=pairs(req.headers),params=pairs(req.params,true);
      const url=text(req.url);
      const r:Saved={id:uid(),name:text(entry.name),group,method,url:params.rows.length?url.split("?")[0]:url,
        headers:headers.rows,disabledHeaders:headers.disabled,params:params.rows,disabledParams:params.disabled,
        format:"none",body:""};
      if (mode==="formUrlEncoded") {
        const form=pairs(body.formUrlEncoded);
        r.format="form";r.form=form.rows;r.disabledForm=form.disabled;
      } else if (mode==="multipartForm") {
        const rows=list(body.multipartForm).map(record), form=pairs(rows.filter(row=>row.type!=="file"));
        r.format="multipart";r.form=form.rows;r.disabledForm=form.disabled;
        r.files=rows.filter(row=>row.type==="file" && row.enabled!==false).flatMap(row=>
          (Array.isArray(row.value) && row.value.length ? row.value : [""]).map(path=>({field:text(row.name),name:fileName(text(path))})));
      } else if (mode!=="none") {
        r.format=mode==="json"?"json":"raw";
        r.body=text(body[mode]);
      }
      if (method==="HEAD" && r.format!=="none") throw Error("Remove the HEAD request body before importing.");
      reviewTemplate(r);
      lib.requests.push(r);
    }
  }
  visit(doc.items,root.id,"",0);
  if (!lib.requests.length) throw Error("No supported Bruno HTTP requests. Scripts and unsupported request types are skipped.");
  return {...validate(lib),skipped:[...skipped]};
}

export function writeBruno(lib:Library,id:string) {
  const root=lib.groups.find(g=>g.id===id && !g.parent);
  if (!root) throw Error("Select a collection.");
  function fields(rows:Pair[],disabled?:number[]) {
    return rows.map(([name,value],i)=>({uid:uid(),name,value,enabled:!disabled?.includes(i)}));
  }
  function requests(group:string) {
    return lib.requests.filter(r=>r.group===group).map((r,i)=>{
      reviewTemplate(r);
      if (!r.url) throw Error("Add a URL to each request before exporting.");
      const mode=({none:"none",raw:"text",json:"json",form:"formUrlEncoded",multipart:"multipartForm"} as const)[r.format];
      const body=mode==="none"?{mode}:{mode,[mode]:mode==="formUrlEncoded"?fields(r.form??[],r.disabledForm):
        mode==="multipartForm"?[...fields(r.form??[],r.disabledForm).map(row=>({...row,type:"text"})),
          ...(r.files??[]).map(file=>({uid:uid(),type:"file",name:file.field,value:[file.name],enabled:true}))]:r.body};
      const params=fields(r.params,r.disabledParams);
      if (params.length && r.url.includes("?")) throw Error("Move URL query values into Params before exporting to Bruno.");
      const query=params.filter(p=>p.enabled).map(p=>encodeURIComponent(p.name)+"="+encodeURIComponent(p.value)).join("&");
      return {uid:uid(),type:"http-request",name:r.name,seq:i+1,request:{
        method:r.method,url:r.url+(query?"?"+query:""),headers:fields(r.headers,r.disabledHeaders),
        params,body,auth:{mode:"none"}}};
    });
  }
  const direct=requests(id);
  const folders=lib.groups.filter(g=>g.parent===id).map((g,i)=>({
    uid:uid(),type:"folder",name:g.name,seq:direct.length+i+1,items:requests(g.id)}));
  return JSON.stringify({version:"1",uid:uid(),name:root.name,items:[...direct,...folders],environments:[]},null,2);
}

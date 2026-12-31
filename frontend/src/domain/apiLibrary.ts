import { dynamicServer, dynamicValue, isDynamic } from "./dynamicValues.ts";
import { emptyChecks, type Checks } from "./responseChecks.ts";
import { needsValue, testLimit, toPointer, validTest, type ResponseTest } from "./responseTests.ts";
import type { Operation } from "./openapi.ts";
import type { Target } from "./serviceLink.ts";
import { methods, originOf, secretHeader, splitAddress, prepare, type Auth, type Draft, type Pair } from "./requests.ts";

export type Named = { id:string; name:string };
export type Group = Named & { parent:string; description?:string };
export type Switches = { disabledParams?:number[]; disabledHeaders?:number[] };
export type Template = Omit<Draft,"id"|"link"|"auth"|"format"|"redirects"> & Switches & {
  checks?:Checks;
  tests?:ResponseTest[];
  /** JSON pointer and the variable that keeps its value. */
  captures?:Pair[];
  target?:Target;
  format:Draft["format"] | "form"; disabledForm?:number[];
};
export type Saved = Named & Template & { group:string };
export type Variable = { key:string; value:string; secret:boolean };
export type Environment = Named & { variables:Variable[] };
export type SavedOperation = {origin:string; operation:Operation; target?:Target; imported:number; digest:string};
export type Library = { specs?:SavedOperation[]; groups:Group[]; requests:Saved[]; environments:Environment[]; active:string };
export const emptyLibrary = (): Library => ({groups:[],requests:[],environments:[],active:""});
export const limit = 4 * 1024 * 1024;

function check(value:unknown, message = "Invalid StackLab collection data."): asserts value {
  if (!value) throw Error(message);
}
function validName(name:string) {
  check(typeof name === "string" && name.trim() && name.length <= 80 && !/[\x00-\x1f]/.test(name),
    "Enter a name of up to 80 characters.");
}
function validPairs(pairs:Pair[], max:number) {
  check(Array.isArray(pairs) && pairs.length <= max && pairs.every(p =>
    Array.isArray(p) && p.length === 2 && p.every(v => typeof v === "string" && v.length <= 8192)));
}
export function validate(lib:Library) {
  check(lib && Array.isArray(lib.groups) && Array.isArray(lib.requests) && Array.isArray(lib.environments));
  if (lib.specs !== undefined) {
    check(Array.isArray(lib.specs) && lib.specs.length <= 500,"Save up to 500 operations per workspace.");
    for (const s of lib.specs) check(s && s.origin && originOf(s.origin)===s.origin &&
      methods.includes(s.operation.method) && typeof s.operation.path==="string" &&
      Array.isArray(s.operation.names) && s.operation.names.length<=16 && Number.isFinite(s.imported));
  }
  const ids = new Set<string>();
  const names = new Set<string>();
  function named(item:Named, scope:string) {
    check(item && typeof item.id === "string" && /^[\w-]{1,80}$/.test(item.id) && !ids.has(item.id));
    ids.add(item.id);
    validName(item.name);
    const key = scope + "/" + item.name.trim().toLowerCase();
    check(!names.has(key),"That name is already in use here.");
    names.add(key);
  }
  const roots = new Set(lib.groups.filter(g => g?.parent === "").map(g => g.id));
  const groups = new Set<string>();
  for (const g of lib.groups) {
    check(g && (g.parent === "" || roots.has(g.parent)), "Choose a collection.");
    named(g,"group/"+g.parent);
    check(g.description === undefined || (typeof g.description === "string" && g.description.length <= 400),"Keep the description under 400 characters.");
    groups.add(g.id);
  }
  for (const r of lib.requests) {
    check(r && groups.has(r.group), "Choose a collection or folder.");
    named(r,"request/"+r.group);
    check(methods.includes(r.method) && typeof r.url === "string" && typeof r.body === "string" &&
      ["json","none","raw","form","multipart"].includes(r.format) && !("auth" in r));
    if (r.checks !== undefined) {
      const c = r.checks;
      check(c && Object.keys(c).length === Object.keys(emptyChecks).length &&
        (Object.keys(emptyChecks) as (keyof Checks)[]).every(k => typeof c[k] === "string" && c[k].length <= 512),
        "Invalid saved response checks.");
    }
    if (r.tests !== undefined) check(Array.isArray(r.tests) && r.tests.length <= testLimit && r.tests.every(validTest),"Invalid saved response tests.");
    if (r.captures !== undefined) {
      check(Array.isArray(r.captures) && r.captures.length <= 16,"Save up to 16 values from each response.");
      validPairs(r.captures,16);
      check(r.captures.every(([pointer]) => pointer.startsWith("/") && pointer.length <= 512),"Start each saved value with /, such as /customer/id.");
      check(r.captures.every(([,key]) => key.length <= 512 && /^[a-zA-Z_][\w.-]*$/.test(key)),"Use variable names starting with a letter or underscore.");
    }
    if (r.target !== undefined) {
      const t = r.target;
      check(t && ["local","desktop","native","stacklab","rootless","podman"].includes(t.engine) &&
        [t.server,t.container,t.port?.host,t.port?.target,t.port?.ip].every(v => typeof v === "string" && v.length));
    }
    validPairs(r.headers,64);
    validPairs(r.params,100);
    if (r.format === "multipart") check(Array.isArray(r.files ?? []) && (r.files ?? []).length <= 20 && (r.files ?? []).every(f =>
      f && [f.field,f.name].every(text => typeof text === "string" && text.length <= 512) &&
      (f.id === undefined || typeof f.id === "string" && f.id.length <= 36) && (f.size === undefined || Number.isFinite(f.size))),"Upload up to 20 files in one request.");
    else check(r.files === undefined);
    if (r.format === "form" || r.format === "multipart") validPairs(r.form ?? [],100);
    else check(r.form === undefined && r.disabledForm === undefined);
    for (const [indices,rows] of [[r.disabledParams,r.params],[r.disabledHeaders,r.headers],[r.disabledForm,r.form ?? []]] as const) {
      check(indices === undefined || (Array.isArray(indices) && new Set(indices).size === indices.length &&
        indices.every(i => Number.isInteger(i) && i >= 0 && i < rows.length)));
    }
    check(!r.headers.some(([key]) => /^(authorization|proxy-authorization|cookie|x-api-key|api-key|apikey|x-auth-token|x-access-token)$/i.test(key.trim().replaceAll("_","-"))),
      "Remove credential headers and use the Auth tab.");
    check(!/^[a-z]+:\/\/[^/?#]*@/i.test(r.url), "Remove credentials from the URL.");
  }
  for (const env of lib.environments) {
    named(env,"environment");
    check(Array.isArray(env.variables));
    const keys = new Set<string>();
    for (const v of env.variables) {
      check(v && typeof v.key === "string" && /^[a-zA-Z_][\w.-]*$/.test(v.key) && !keys.has(v.key),
        "Use unique variable names starting with a letter or underscore.");
      check(typeof v.secret === "boolean" && typeof v.value === "string");
      keys.add(v.key);
    }
  }
  check(lib.active === "" || lib.environments.some(e => e.id === lib.active));
  return lib;
}

// Check writes separately so older templates remain readable and editable.
export function reviewTemplate(request:Template) {
  const sensitive = /^(authorization|proxyauthorization|cookie|setcookie|password|passwd|secret|clientsecret|token|accesstoken|refreshtoken|authtoken|xauthtoken|xaccesstoken|apikey|xapikey|privatekey)$/i;
  function field(key:string,value:unknown) {
    if (!sensitive.test(key.trim().replace(/[-_.]/g,"")) || value == null) return;
    check(typeof value === "string" && (!value.trim() || /^\{\{[^{}]+\}\}$/.test(value.trim())),
      "Remove credential values before saving or exporting. Use Auth for secrets.");
  }
  check(!/^(?:[a-z]+:\/\/)?[^/?#]*@/i.test(request.url.trim()),"Remove credentials from the URL.");
  if (request.checks?.expected) {
    for (const key of request.checks.pointer.split("/")) field(key, request.checks.expected);
  }
  for (const test of request.tests ?? []) if (needsValue(test.op) && test.op !== "type")
    for (const key of test.from === "json" ? toPointer(test.path).split("/") : [test.path]) field(key, test.value);
  const query = request.url.split("#")[0].split("?").slice(1).join("?");
  new URLSearchParams(query).forEach((value,key)=>field(key,value));
  for (const [key,value] of [...request.params,...request.headers,...(request.form ?? [])]) field(key,value);
  let data:unknown;
  try { data = JSON.parse(request.body); } catch { return; }
  const stack = [data];
  while (stack.length) {
    const current = stack.pop();
    if (!current || typeof current !== "object") continue;
    for (const [key,value] of Object.entries(current)) {
      field(key,value);
      if (value && typeof value === "object") stack.push(value);
    }
  }
}

export function copyVariables(env:Environment):Variable[] {
  return env.variables.map(({key,value,secret}) => ({key,value:secret ? "" : value,secret}));
}

export function serialize(lib:Library) {
  validate(lib);
  lib.requests.forEach(reviewTemplate);
  const environments = lib.environments.map(e => ({...e,variables:copyVariables(e)}));
  const data = JSON.stringify({...lib,environments});
  check(new TextEncoder().encode(data).length <= limit,"The API library exceeds 4 MiB.");
  return data;
}

/** File locations belong to one computer, so shared requests keep only the names. */
export const unlinked = <T extends Pick<Template,"files">>(request:T):T => request.files ? {...request,files:request.files.map(({field,name}) => ({field,name}))} : request;

export function exportData(lib:Library, root:string) {
  const groups = lib.groups.filter(g => g.id === root || g.parent === root);
  const requests = lib.requests.filter(r => groups.some(g => g.id === r.group)).map(({target, ...portable}) => unlinked(portable));
  requests.forEach(reviewTemplate);
  return JSON.stringify({version:requests.some(r => r.format === "form" || r.format === "multipart" || r.disabledParams?.length || r.disabledHeaders?.length) ? 2 : 1,groups,requests});
}

export function importData(data:string): Pick<Library,"groups"|"requests"> {
  check(new TextEncoder().encode(data).length <= limit,"Choose a file up to 4 MiB.");
  const parsed = JSON.parse(data);
  check(parsed?.version === 1 || parsed?.version === 2, "Choose a StackLab collection JSON file.");
  const {groups,requests} = validate({...emptyLibrary(),groups:parsed.groups,requests:parsed.requests});
  check(groups.filter(g => !g.parent).length === 1,"Import one collection at a time.");
  const ids = new Map(groups.map(g => [g.id,crypto.randomUUID()]));
  return {
    groups:groups.map(g => ({name:g.name,id:ids.get(g.id)!,parent:ids.get(g.parent) ?? "",...(g.description ? {description:g.description} : {})})),
    requests:requests.map(({checks,tests,captures,name,group,url,method,params,headers,format,body,disabledParams,disabledHeaders,form,disabledForm,files}) =>
      unlinked({checks,...(tests?.length ? {tests} : {}),...(captures?.length ? {captures} : {}),id:crypto.randomUUID(),name,group:ids.get(group)!,url,method,params,headers,format,body,disabledParams,disabledHeaders,form,disabledForm,...(files ? {files} : {})})),
  };
}

export function interpolate(text:string, env?:Environment, auth = false) {
  return text.replace(/\{\{\s*(\$?[\w.-]+)\s*\}\}/g, (_,key:string) => {
    if (isDynamic(key)) {
      const made = dynamicValue(key);
      check(made !== undefined, key + " is not a known dynamic value.");
      return made;
    }
    const v = env?.variables.find(v => v.key === key);
    check(v && (!v.secret || v.value), "Set " + key + " in the active environment.");
    check(auth || !v.secret, "Use secret variables only in Auth.");
    return v.value;
  });
}
export function destination(url:string, env?:Environment) {
  if (dynamicServer(url)) return "";
  try { return originOf(splitAddress(interpolate(url,env)).url); } catch { return ""; }
}
export function included(rows:Pair[], disabled:number[] = []) {
  return rows.filter(([k,v],i) => (k || v) && !disabled.includes(i));
}

// Empty editing rows are not part of a saved request. Remap switches after removing them.
export function templateOf(d:Template):Template {
  function clean(rows:Pair[], skipped:number[] = []) {
    const result:Pair[] = [], disabled:number[] = [];
    rows.forEach(([key,value],i) => {
      if (!key && !value) return;
      if (skipped.includes(i)) disabled.push(result.length);
      result.push([key,value]);
    });
    return {rows:result,disabled:disabled.length ? disabled : undefined};
  }
  const params = clean(d.params,d.disabledParams);
  const headers = clean(d.headers,d.disabledHeaders);
  const form = d.format === "form" || d.format === "multipart" ? clean(d.form ?? [],d.disabledForm) : undefined;
  return {checks:d.checks && Object.values(d.checks).some(Boolean) ? d.checks : undefined,
    ...(d.tests?.length ? {tests:d.tests} : {}),
    ...(d.captures?.some(([pointer,key]) => pointer && key) ? {captures:d.captures.filter(([pointer,key]) => pointer && key)} : {}),target:d.target,method:d.method,url:d.url,format:d.format,body:d.format === "none" || form ? "" : d.body,
    form:form?.rows,disabledForm:form?.disabled,...(d.format === "multipart" ? {files:(d.files ?? []).map(({field,name,size,id}) => ({field,name,size,id}))} : {}),
    params:params.rows,headers:headers.rows,disabledParams:params.disabled,disabledHeaders:headers.disabled};
}

/** `typed` allows secret variables in credential headers. Only the editor uses it, never a collection run. */
export function resolveRequest(d:Template & Pick<Draft,"id"|"auth">, env?:Environment, typed = false) {
  const value = (s:string) => interpolate(s,env);
  const pairs = (list:Pair[]) => list.map(([k,v]):Pair => [value(k),value(v)]);
  const url = value(d.url);
  const headers = included(d.headers,d.disabledHeaders).map(([k,v]):Pair => [value(k),interpolate(v,env,typed && secretHeader.test(k.trim()))]);
  let body = "";
  if (d.format === "form") {
    const fields = pairs(included(d.form ?? [],d.disabledForm));
    check(fields.every(([key]) => key.trim()), "Each form field needs a name.");
    body = new URLSearchParams(fields).toString();
    const contentType = headers.find(([key]) => key.trim().toLowerCase() === "content-type");
    const mime = "application/x-www-form-urlencoded";
    if (!contentType) headers.push(["Content-Type",mime]);
    else check(contentType[1].split(";")[0].trim().toLowerCase() === mime,
      "Remove the conflicting Content-Type header to send a URL-encoded form.");
  } else if (d.format !== "none" && d.format !== "multipart") body = value(d.body);
  const upload = d.format !== "multipart" ? {} : {form:pairs(included(d.form ?? [],d.disabledForm)),files:(d.files ?? []).map(file => ({...file,field:value(file.field)}))};
  if (upload.form && upload.files) {
    check(upload.form.length || upload.files.length,"Add a field or a file to upload.");
    check([...upload.form.map(([key]) => key),...upload.files.map(file => file.field)].every(key => key.trim() && !key.includes("=")),"Each form field needs a name without an equals sign.");
    const lost = upload.files.find(file => !file.id);
    check(!lost || !typed,"Choose " + (lost?.name || "the file") + " in Body before sending.");
  }
  // These checks need the redirect itself.
  const redirects = !String(d.checks?.status ?? "").trim().startsWith("3") && !/^location\b/i.test(d.checks?.header.trim() ?? "") &&
    !d.tests?.some(test => test.from === "header" && /^location$/i.test(test.path.trim()) || test.from === "status" && test.op === "equals" && test.value.trim().startsWith("3"));
  return prepare({id:d.id,redirects,...upload,method:d.method,format:d.format === "form" ? "raw" : d.format,url,
    params:pairs(included(d.params,d.disabledParams)),headers,body,
    auth:d.auth && {...d.auth,name:value(d.auth.name),secret:interpolate(d.auth.secret,env,true)}});
}

export function newCollectionRequest(lib:Library, group:string):Saved {
  const names = new Set(lib.requests.filter(r => r.group === group).map(r => r.name.trim().toLowerCase()));
  let name = "New Request";
  for (let n = 2; names.has(name.toLowerCase()); n++) name = "New Request " + n;
  return {id:crypto.randomUUID(),group,name,method:"GET",url:"",params:[],headers:[],format:"none",body:""};
}

export function flaggedTemplates(lib:Library) {
  return lib.requests.filter(request => {
    try { reviewTemplate(request); return false; }
    catch { return true; }
  });
}

export function repairTemplates(lib:Library, changes:Map<string,string>):Library {
  const requests = lib.requests.map(r => {
    const raw = changes.get(r.id);
    if (raw === undefined) return r;
    const fields = JSON.parse(raw);
    check(fields && typeof fields.url === "string" && typeof fields.body === "string" &&
      Array.isArray(fields.params) && Array.isArray(fields.headers) &&
      (!r.form || Array.isArray(fields.form)), "Keep all original fields in the review.");
    return {...r,url:fields.url,headers:fields.headers,params:fields.params,body:fields.body,
      form:r.form ? fields.form : undefined};
  });
  const updated = validate({...lib,requests});
  requests.forEach(reviewTemplate);
  return updated;
}

export function duplicateRequest(lib:Library, source:Saved):Saved {
  const siblings = lib.requests.filter(r => r.group === source.group);
  return {...structuredClone(source),id:crypto.randomUUID(),name:copyName(source,siblings)};
}

function copyName(source:Named, siblings:Named[]) {
  const used = new Set(siblings.map(r => r.name.trim().toLowerCase()));
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? " (copy)" : " (copy " + n + ")";
    const name = source.name.slice(0,80 - suffix.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + suffix;
    if (!used.has(name.toLowerCase())) return name;
  }
}

export function duplicateGroup(lib:Library, source:Group) {
  const siblings = lib.groups.filter(g => g.parent === source.parent);
  const copy = {...source,id:crypto.randomUUID(),name:copyName(source,siblings)};
  const folders = lib.groups.filter(g => g.parent === source.id);
  const copies = folders.map(g => ({...g,id:crypto.randomUUID(),parent:copy.id}));
  const ids = new Map([[source.id,copy.id]]);
  folders.forEach((g,i) => ids.set(g.id,copies[i].id));
  const requests = lib.requests.filter(r => ids.has(r.group)).map(r =>
    ({...structuredClone(r),id:crypto.randomUUID(),group:ids.get(r.group)!}));
  return {copy,library:{...lib,groups:[...lib.groups,copy,...copies],requests:[...lib.requests,...requests]}};
}

export function moveRequest(lib:Library, id:string, group:string):Library {
  const source = lib.requests.find(r => r.id === id);
  if (!source || source.group === group || !lib.groups.some(g => g.id === group)) return lib;
  return {...lib,requests:lib.requests.map(r => r.id === id ? {...r,group} : r)};
}

export function variableIssues(d:Template, auth:Auth|null, env?:Environment) {
  const variables = new Map(env?.variables.map(v => [v.key,v]));
  const errors = new Set<string>();
  function inspect(text:string, allowSecret = false) {
    for (const [,key] of text.matchAll(/\{\{\s*(\$?[\w.-]+)\s*\}\}/g)) {
      if (isDynamic(key)) { if (dynamicValue(key) === undefined) errors.add(key + " is not a known dynamic value"); continue; }
      const entry = variables.get(key);
      if (entry?.secret && !allowSecret) errors.add(key + " is for Auth only");
      else if (!entry || (entry.secret && !entry.value)) errors.add("Set " + key + " in the active environment");
    }
  }
  inspect(d.url);
  if (dynamicServer(d.url)) errors.add("Dynamic values cannot be part of the server name");
  const rows = included(d.params,d.disabledParams);
  for (const [key,value] of included(d.headers,d.disabledHeaders)) { inspect(key); inspect(value,secretHeader.test(key.trim())); }
  if (d.format === "form" || d.format === "multipart") rows.push(...included(d.form ?? [],d.disabledForm),...(d.files ?? []).map((file):Pair => [file.field,""]));
  else if (d.format !== "none") inspect(d.body);
  for (const [key,value] of rows) { inspect(key); inspect(value); }
  if (auth) { inspect(auth.name); inspect(auth.secret,true); }
  return [...errors];
}

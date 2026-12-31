import test from "node:test";
import assert from "node:assert/strict";
import { variableIssues, duplicateGroup, duplicateRequest, moveRequest, copyVariables, flaggedTemplates, repairTemplates, destination, exportData, importData, resolveRequest, serialize, validate } from "../src/domain/apiLibrary.ts";

const env = {id:"dev",name:"Development",variables:[
  {key:"baseUrl",value:"https://example.test",secret:false},
  {key:"token",value:"private-value",secret:true},
  {key:"user",value:"Jo",secret:false},
]};
const request = {id:"req",name:"Create",method:"POST",url:"{{baseUrl}}/users",group:"users",
  headers:[["X-Name","{{ user }}"]],params:[["name","{{user}}"]],format:"json",body:'{"name":"{{user}}"}'};
const library = {groups:[{id:"root",name:"My API",parent:""},{id:"users",name:"Users",parent:"root"},
  {id:"other",name:"Other",parent:""}],requests:[request],active:env.id,environments:[env]};
test("workspace storage retains templates but omits session secrets", () => {
  const document = serialize(library);
  assert.ok(!document.includes("private-value"));
  const loaded = validate(JSON.parse(document));
  assert.equal(loaded.environments[0].variables[1].value,"");
  assert.deepEqual(loaded.requests,[request]);
  assert.throws(() => serialize({...library,requests:[{...request,auth:{secret:"hidden"}}]}));
  assert.throws(() => serialize({...library,requests:[{...request,headers:[["Authorization","hidden"]]}]}));
  assert.throws(() => serialize({...library,environments:[{...env,variables:[...env.variables,env.variables[0]]}]}));
});
test("single collection exports remap IDs and never include other collections or environments", () => {
  const data = exportData(library,"root");
  assert.doesNotMatch(data,/Other|private-value|example.test/);
  const {groups,requests} = importData(data);
  assert.equal(groups.length,2);
  assert.notEqual(groups[0].id,"root");
  assert.equal(groups[1].parent,groups[0].id);
  assert.equal(requests[0].group,groups[1].id);
  assert.equal(requests[0].body,request.body);
  assert.throws(() => importData('{"version":1,"groups":[],"requests":[]}'));
  assert.throws(() => importData(data.replace('"POST"','"CONNECT"')));
  assert.throws(() => validate({...library,requests:[{...request,group:"missing"}]}));
});
test("resolve templates once and keep authentication bound to the original destination", () => {
  const origin = destination(request.url,env);
  const draft = {...request,auth:{kind:"bearer",name:"",origin,secret:"{{token}}"}};
  const result = resolveRequest(draft,env);
  assert.equal(result.url,"https://example.test/users");
  assert.equal(result.body,'{"name":"Jo"}');
  assert.deepEqual(result.params,[["name","Jo"]]);
  assert.deepEqual(result.headers,[["X-Name","Jo"]]);
  assert.equal(result.auth.secret,"private-value");
  assert.throws(() => resolveRequest(draft),/baseUrl/);
  assert.throws(() => resolveRequest({...draft,url:"https://other.test"},env),/authentication/);
  assert.throws(() => resolveRequest({...draft,url:"https://example.test/{{token}}"},env),/secret variables/);
  assert.throws(() => resolveRequest(draft,JSON.parse(serialize(library)).environments[0]),/token/);
});

test("collection plus creates a unique, persistent GET row in its target folder", async () => {
  const {newCollectionRequest} = await import("../src/domain/apiLibrary.ts");
  const first = newCollectionRequest(library,"users");
  const next = {...library,requests:[...library.requests,first]};
  const loaded = validate(JSON.parse(serialize(next)));
  assert.deepEqual(loaded.requests.at(-1),first);
  assert.equal(first.method,"GET");
  assert.equal(first.url,"");
  assert.equal(first.group,"users");
  assert.equal(newCollectionRequest(loaded,"users").name,"New Request 2");
  assert.equal(newCollectionRequest(loaded,"other").name,"New Request");
});

test("field switches survive storage, import and removal of blank rows, without leaking into IPC", async () => {
  const {templateOf} = await import("../src/domain/apiLibrary.ts");
  const template = templateOf({...request,params:[["",""],["skip","{{missing}}"],["name","{{user}}"]],
    headers:[["X-Ignored","{{missing}}"],["X-Name","{{user}}"]],disabledParams:[1],disabledHeaders:[0]});
  const data = {...library,requests:[{...request,...template}]};
  const exported = exportData(validate(JSON.parse(serialize(data))),"root");
  assert.equal(JSON.parse(exported).version,2);
  const [saved] = importData(exported).requests;
  assert.deepEqual(saved.disabledParams,[0]);
  assert.deepEqual(saved.disabledHeaders,[0]);
  const wire = resolveRequest({...saved,auth:null},env);
  assert.deepEqual(wire.params,[["name","Jo"]]);
  assert.deepEqual(wire.headers,[["X-Name","Jo"]]);
  assert.deepEqual(Object.keys(wire).sort(),["auth","body","format","headers","id","method","params","redirects","url"]);
  assert.throws(() => validate({...library,requests:[{...request,disabledHeaders:[1]}]}));
});

test("form body preserves ordered duplicate keys, encodes values and skips unchecked fields", async () => {
  const {templateOf} = await import("../src/domain/apiLibrary.ts");
  const template = templateOf({...request,format:"form",headers:[],form:[
    ["name","{{user}}"],["tag","a & +"],["tag","{{missing}}"],["tag","b=c"]],disabledForm:[2]});
  const data = exportData({...library,requests:[{...request,...template}]},"root");
  const [saved] = importData(data).requests;
  const sent = resolveRequest({...saved,auth:null},env);
  assert.equal(sent.format,"raw");
  assert.equal(sent.body,"name=Jo&tag=a+%26+%2B&tag=b%3Dc");
  assert.deepEqual(sent.headers,[["Content-Type","application/x-www-form-urlencoded"]]);
  assert.throws(() => resolveRequest({...saved,headers:[["content-type","application/json"]],auth:null},env),/conflicting/);
  assert.throws(() => resolveRequest({...saved,form:[["","text"]],auth:null},env),/needs a name/);
});

test("JSON formatting preserves exact numbers, duplicate keys and escaped strings", async () => {
  const {prettyJson} = await import("../src/domain/json.ts");
  const formatted = prettyJson('{"a":12345678901234567890,"a":"a,b:c","b":[{}]}');
  assert.equal(formatted,'{\n  "a": 12345678901234567890,\n  "a": "a,b:c",\n  "b": [\n    {}\n  ]\n}');
  assert.equal(prettyJson('{"id":}'),undefined);
  const source = {item:'a"b\\c'};
  assert.deepEqual(JSON.parse(prettyJson(JSON.stringify(source))),source);
});

test("JSON body tools preserve exact tokens and provide live feedback", async () => {
  const {prettyJson,minifyJson,checkJson,arrangeJson,repairJson,shiftLines,jsonNewline} = await import("../src/domain/json.ts");
  const {jsonProblem} = await import("../src/domain/jsonProblem.ts");
  const sample = String.raw`{"id":9999999999999999999,"id":1.000e+4,"s":" a  b \" text ","ok":true}`;
  assert.equal(minifyJson(prettyJson(sample)),sample);
  assert.equal(minifyJson('{"bad":}'),undefined);
  assert.equal(checkJson("[]").text,"Valid JSON");
  assert.equal(checkJson(" ").state,"empty");
  assert.match(checkJson('{"a":{{amount}}}').text,/Valid JSON.*on send/);
  assert.equal(checkJson('{ {{fields}} }').state,"later");
  assert.equal(checkJson('{"a":"{{x}}",}').state,"invalid");
  for (const [text,line,message] of [['{"a":}',1,/value before }/],['{\n"a":1\n"b":2}',3,/comma before/],['{"a":1,\n}',1,/extra comma/],["{'a':1}",1,/double quotes/],['{a:1}',1,/names/],
    ['{"a":True}',1,/true/],['{"a":"x\n}',1,/Close/],['{"a":1',1,/Add }/],['[1}',1,/Use ]/],['{} x',1,/after the end/],['{"a" 1}',1,/colon/],['{"a":01}',1,/number/],['{"a":tea}',1,/Put text/],['"\\x"',1,/backslash/]]) {
    const check = checkJson(text);
    assert.equal(check.state,"invalid",text); assert.equal(check.line,line,text); assert.match(check.text,message,text);
  }
  assert.deepEqual(JSON.parse(repairJson(`{ // note\n name: 'Da"ra', "ok": True "list": [1,2,], }`)),{name:'Da"ra',ok:true,list:[1,2]});
  assert.equal(repairJson('{"a":tea}'),'{"a":tea}');
  assert.equal(arrangeJson('{"a":{{x}},"b":"{{ y }}","c":[{{ $guid }}]}',prettyJson),'{\n  "a": {{x}},\n  "b": "{{ y }}",\n  "c": [\n    {{ $guid }}\n  ]\n}');
  assert.deepEqual(shiftLines("a\n  b\nc",0,6,false),{from:0,to:5,insert:"  a\n    b"});
  assert.equal(shiftLines("a\n  b",3,3,true).insert,"b");
  // The checker and the parser must agree on every text.
  const parts = ['{','}','[',']',',',':','"a"','1','-0.5e3','true','null',' ','\n','"\\n"','01','"','\\',"'",'x'];
  let seed = 7;
  for (let n = 0; n < 20000; n++) {
    let text = "";
    for (let k = 0; k < 1 + n % 9; k++) text += parts[seed = (seed * 48271) % 2147483647, seed % parts.length];
    let ok = true; try { JSON.parse(text); } catch { ok = false; }
    assert.equal(jsonProblem(text) === undefined,ok,JSON.stringify(text));
  }
  assert.deepEqual(jsonNewline("  []",3),{insert:"\n    \n  ",cursor:8});
});

import { publishedServices, reviewedService } from "../src/domain/serviceLink.ts";
import { templateOf } from "../src/domain/apiLibrary.ts";

test("linked templates persist identity locally and reject port reuse or reconnect", () => {
  const port = {host:"18080",target:"8000/tcp",ip:"127.0.0.1"};
  const runtime = {engine:"local",server:"docker-a",connection:{generation:"first"}};
  const row = {runtime,id:"a".repeat(64),name:"orders",state:"running",ports:[port]};
  const [service] = publishedServices([row]);
  const url = service.origin + "/orders/1";
  const saved = {...request,...templateOf({...request,url,target:service.target})};
  const lib = {...library,requests:[saved]};
  const [{target}] = validate(JSON.parse(serialize(lib))).requests;
  assert.deepEqual(target,service.target);
  assert.ok(!exportData(lib,"root").includes(row.id));
  assert.ok(reviewedService([service],target,"first",service.origin));
  assert.equal(reviewedService([service],target,"second",service.origin),undefined);
  assert.equal(reviewedService([service],target,"first","http://127.0.0.1:18081"),undefined);
  for (const change of [{state:"stopped"},{id:"b".repeat(64)},{runtime:{...runtime,server:"docker-b"}},
    {ports:[{...port,target:"9000/tcp"}]},{ports:[{...port,ip:"0.0.0.0"}]}]) {
    assert.equal(reviewedService(publishedServices([{...row,...change}]),target,"first",service.origin),undefined);
  }
});

test("credential literals are blocked on save and export, including disabled fields", () => {
  for (const patch of [
    {url:"{{base}}/?access%5ftoken=synthetic"},
    {params:[["client-secret","synthetic"]],disabledParams:[0]},
    {format:"form",form:[["password","synthetic"]]},
    {body:'{"account":[{"private_key":"synthetic"}]}'},
  ]) {
    const lib = {...library,requests:[{...request,...patch}]};
    assert.throws(()=>serialize(lib),/credential values/);
    assert.throws(()=>exportData(lib,"root"),/credential values/);
  }
  assert.doesNotThrow(()=>serialize({...library,requests:[{...request,body:'{"password":"{{pass}}"}'}]}));
});

test("multiple legacy requests can be repaired together without changing ownership", () => {
  const old = {...library,requests:[request,{...request,id:"two",name:"Two",params:[["token","sample"]]},
    {...request,id:"three",name:"Three",body:'{"password":"sample"}'}]};
  const flagged = flaggedTemplates(old);
  assert.deepEqual(flagged.map(r=>r.id),["two","three"]);
  const edits = new Map(flagged.map(r=>[r.id,JSON.stringify({...request,group:"other"})]));
  assert.throws(()=>repairTemplates(old,new Map([["two",edits.get("two")]])));
  const fixed = repairTemplates(old,edits);
  assert.doesNotMatch(serialize(fixed),/sample/);
  assert.equal(fixed.requests[0],request);
  assert.equal(fixed.requests[2].group,"users");
  assert.equal(fixed.requests[2].id,"three");
  assert.equal(flaggedTemplates(old).length,2);
});

test("one collection can target independent environments without copying secrets", () => {
  const staging = {id:"stage",name:"Staging",variables:copyVariables(env)};
  assert.deepEqual(staging.variables[1],{key:"token",value:"",secret:true});
  staging.variables[0].value = "https://stage.test";
  const saved = validate(JSON.parse(serialize({...library,environments:[env,staging],active:staging.id})));
  const draft = {...saved.requests[0],auth:null};
  assert.equal(resolveRequest(draft,saved.environments.find(e => e.id === saved.active)).url,"https://stage.test/users");
  assert.equal(resolveRequest(draft,env).url,"https://example.test/users");
  assert.equal(env.variables[1].value,"private-value");
  assert.equal(saved.requests[0].url,"{{baseUrl}}/users");
});

test("duplicate requests have independent fields and unique bounded names", () => {
  const copy = duplicateRequest(library,request);
  assert.notEqual(copy.id,request.id);
  assert.equal(copy.name,"Create (copy)");
  copy.headers[0][1] = "changed";
  assert.equal(request.headers[0][1],"{{ user }}");
  const next = {...library,requests:[request,copy]};
  assert.equal(duplicateRequest(next,request).name,"Create (copy 2)");
  assert.ok(duplicateRequest(next,{...request,name:"a".repeat(80)}).name.length <= 80);
  assert.deepEqual(validate(JSON.parse(serialize(next))).requests[1],copy);
});

test("moves keep request identity and prevent collisions before persistence", () => {
  const moved = moveRequest(library,request.id,"other");
  assert.deepEqual(validate(JSON.parse(serialize(moved))).requests,[{...request,group:"other"}]);
  assert.equal(moveRequest(library,request.id,"missing"),library);
  assert.equal(moveRequest(library,request.id,"users"),library);
  assert.deepEqual(moveRequest(moved,request.id,"users"),library);
  const conflict = {...library,requests:[request,{...request,id:"second",name:"CREATE",group:"other"}]};
  assert.throws(() => serialize(moveRequest(conflict,request.id,"other")),/already in use/);
  assert.equal(request.group,"users");
});

test("duplicating a collection remaps folders and requests without copying workspace state", () => {
  const {copy,library:next} = duplicateGroup(library,library.groups[0]);
  const child = next.groups.find(g => g.parent === copy.id);
  assert.equal(copy.name,"My API (copy)");
  assert.equal(child.name,"Users");
  assert.equal(next.requests[1].group,child.id);
  assert.notEqual(next.requests[1].id,request.id);
  assert.equal(next.environments,library.environments);
  const folder = duplicateGroup(next,child);
  assert.equal(folder.copy.parent,copy.id);
  assert.equal(folder.copy.name,"Users (copy)");
  assert.equal(validate(JSON.parse(serialize(folder.library))).requests.length,3);
});

test("variable warnings match active fields and Auth restrictions", () => {
  const auth = {kind:"bearer",origin:"https://example.test",name:"",secret:"{{token}}"};
  assert.deepEqual(variableIssues(request,auth,env),[]);
  const draft = {...request,headers:[["a","{{token}}"],["b","{{ignored}}"]],disabledHeaders:[1],
    format:"form",form:[["id","{{missing}}"]],body:"{{unused}}"};
  assert.deepEqual(variableIssues(draft,null,env),["token is for Auth only","Set missing in the active environment"]);
  assert.deepEqual(variableIssues(request,auth,{...env,variables:copyVariables(env)}),["Set token in the active environment"]);
});

test("secret variables work in credential headers only from the editor", () => {
  const draft = {...request,headers:[["Authorization","Bearer {{token}}"]],disabledHeaders:[],auth:null};
  const secret = env.variables.find(v => v.key === "token").value;
  assert.deepEqual(variableIssues(draft,null,env),[]);
  assert.deepEqual(resolveRequest({...draft,id:"a"},env,true).headers[0],["Authorization","Bearer " + secret]);
  assert.throws(() => resolveRequest({...draft,id:"a"},env),/secret variables/);
  assert.equal(destination("https://good.test@evil.test/a"),"https://evil.test");
});

test("text pasted into an empty name becomes rows", async () => {
  const { pastedRows } = await import("../src/domain/requests.ts");
  assert.deepEqual(pastedRows("?page=2&sort=a+b", false, 100), { rows: [["page","2"],["sort","a b"]], disabled: [] });
  assert.deepEqual(pastedRows("Accept: text/plain\n// X-Debug: 1", true, 64), { rows: [["Accept","text/plain"],["X-Debug","1"]], disabled: [1] });
  assert.deepEqual(pastedRows("Accept: text/plain", true, 64)?.rows, [["Accept","text/plain"]]);
  for (const plain of ["page", "c2VjcmV0==", "created:after", ""]) assert.equal(pastedRows(plain, false, 100), undefined);
  assert.equal(pastedRows("a=1&b=2", false, 1), undefined);
});

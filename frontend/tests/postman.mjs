import assert from "node:assert/strict";
import test from "node:test";
import { readPostman, writePostman, readEnvironment, writeEnvironment } from "../src/domain/postman.ts";
import { resolveRequest, serialize } from "../src/domain/apiLibrary.ts";

const schema = "https://schema.getpostman.com/json/collection/v2.1.0/collection.json";
const collection = items => JSON.stringify({ info:{name:"Services",schema},item:items,
  auth:{type:"bearer",bearer:[{key:"token",value:"private-token"}]},
  event:[{listen:"prerequest",script:{exec:["unsafe-script"]}}] });
const request = {name:"Create",request:{
  method:"POST",url:{raw:"{{baseUrl}}/users?tag=a&tag=b",query:[
    {key:"tag",value:"a"},{key:"tag",value:"b"},{key:"skip",value:"{{missing}}",disabled:true}]},
  header:[{key:"X-Mode",value:"test"},{key:"X-Skip",value:"no",disabled:true}],
  body:{mode:"raw",raw:'{"enabled":true}',options:{raw:{language:"json"}}}
}};

test("Postman 2.1 round trip preserves request semantics without scripts or auth", () => {
  const lib = readPostman(collection([{name:"API",item:[{name:"Users",item:[request,request]}]}]));
  assert.deepEqual(lib.groups.map(g => g.name),["Services","API","API / Users"]);
  assert.deepEqual(lib.requests.map(r => r.name),["Create","Create (2)"]);
  assert.doesNotMatch(serialize(lib),/private-token|unsafe-script/);
  const exported = writePostman(lib,lib.groups[0].id);
  assert.equal(JSON.parse(exported).info.schema,schema);
  assert.equal(JSON.parse(exported).item[1].item[0].request.url.raw,"{{baseUrl}}/users?tag=a&tag=b");
  const [r] = readPostman(exported).requests;
  const wire = resolveRequest({...r,auth:null},{variables:[{key:"baseUrl",value:"http://localhost:3000"}]});
  assert.equal(wire.url,"http://localhost:3000/users");
  assert.deepEqual(wire.params,[["tag","a"],["tag","b"]]);
  assert.deepEqual(wire.headers,[["X-Mode","test"]]);
  assert.equal(wire.format,"json");
  assert.equal(wire.body,'{"enabled":true}');
});
test("supports structured URLs, raw query strings, and disabled form keys", () => {
  const lib = readPostman(collection([{name:"Submit",request:{method:"POST",
    url:{protocol:"https",host:["api","test"],path:["v1","messages"],port:"8080"},
    body:{mode:"urlencoded",urlencoded:[{key:"skip",value:"no",disabled:true},{key:"text",value:"a & b"}]}}},
    {name:"Health",request:"https://example.test/health?check=1"}]));
  const [submit,health] = readPostman(writePostman(lib,lib.groups[0].id)).requests;
  assert.equal(submit.url,"https://api.test:8080/v1/messages");
  assert.equal(resolveRequest({...submit,auth:null}).body,"text=a+%26+b");
  assert.equal(health.url,"https://example.test/health?check=1");
});
test("unsupported files and credential headers fail before storage", () => {
  assert.throws(() => readPostman("{}"));
  assert.throws(() => readPostman(collection([{name:"Upload",request:{...request.request,body:{mode:"file"}}}])),/Unsupported body/);
  assert.throws(() => readPostman(collection([{name:"Credentials",request:{...request.request,header:[{key:"Authorization",value:"Bearer token"}]}}])),/credential headers/);
});
test("Postman environments drop disabled entries and never transfer secrets", () => {
  const env = readEnvironment(JSON.stringify({name:"Local",_postman_variable_scope:"environment",values:[
    {key:"baseUrl",value:"http://localhost:3000",enabled:true},
    {key:"apiToken",value:"ignore"}, {key:"foo",value:"hidden",type:"secret"},
    {key:"unused",enabled:false,value:"ignored"}]}));
  assert.deepEqual(env.variables.map(v => v.value),["http://localhost:3000","",""]);
  env.variables[1].value="session-value";
  const exported = writeEnvironment(env);
  assert.doesNotMatch(exported,/session-value|ignored|hidden/);
  assert.equal(readEnvironment(exported).variables[1].secret,true);
});

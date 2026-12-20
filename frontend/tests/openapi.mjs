import test from "node:test";
import assert from "node:assert/strict";
import { previewSchema, operationDraft } from "../src/domain/openapi.ts";
import { simulateHttp } from "../src/demo/requests.ts";
import { demoInventory } from "../src/demo/containers.ts";

const origin = "http://127.0.0.1:18080";
const url = origin + "/openapi.json";
const preview = paths => previewSchema({url, body:JSON.stringify({
  openapi:"3.0.3", servers:[{url:"https://other.test"}], paths
})});

test("demo schema opens an isolated order draft and handles missing orders", async () => {
  const {rows} = await demoInventory().inventory();
  const send = draft => simulateHttp({...draft,params:[]}, rows);
  const doc = previewSchema(send({url,method:"GET"}));
  const order = doc.operations.find(o => o.path === "/orders/{order_id}");
  const draft = id => operationDraft(doc.origin, order, [id]);
  assert.deepEqual(draft("1"), {method:"GET",url:origin+"/orders/1"});
  assert.equal(send(draft("1")).status, 200);
  assert.equal(send(draft("2")).status, 404);
  for (const id of ["","..","a/b","?q","{{token}}","%2F"]) assert.throws(() => draft(id));
});

test("local pointers are bounded and servers cannot replace the source", () => {
  const doc = preview({
    "/one": {post:{}}, "/two": {$ref:"#/paths/~1one"},
    "/cycle": {$ref:"#/paths/~1cycle"}, "/external": {$ref:"https://other.test"},
    "//other.test": {get:{}}, "/../admin": {get:{}}, "/%2e%2e": {get:{}},
  });
  assert.equal(doc.skipped,5);
  assert.equal(doc.operations.length,2);
  assert.deepEqual(operationDraft(doc.origin,doc.operations[1],[]),{method:"POST",url:origin+"/two"});
});

test("reject malformed, incomplete, oversized and unsupported documents", () => {
  for (const body of ["{","x".repeat(1048577),'{"openapi":"3.2.0","paths":{}}'])
    assert.throws(() => previewSchema({url,body}));
  assert.throws(() => previewSchema({url,truncated:true,body:'{"openapi":"3.1.1","paths":{}}'}));
  assert.throws(() => preview(Object.fromEntries(Array.from({length:501},(_,i)=>["/"+i,{get:{}}]))));
});

import {operationFields} from "../src/domain/openapi.ts";
test("schema fields are inert and local references resolve without importing values",()=>{
  const doc={openapi:"3.1.0",components:{parameters:{q:{in:"query",name:"limit",example:"private"}},
    schemas:{Input:{properties:{title:{default:"private"},"{{token}}":{}}}}},
    paths:{"/orders":{parameters:[{$ref:"#/components/parameters/q"}],post:{
      parameters:[{in:"query",name:"limit"},{in:"header",name:"Authorization"}],
      requestBody:{content:{"application/json":{schema:{$ref:"#/components/schemas/Input"}}}}}}}};
  const fields=operationFields(previewSchema({url,body:JSON.stringify(doc)}).operations[0]);
  assert.deepEqual(fields.params,[["limit",""]]);
  assert.deepEqual(fields.disabledParams,[0]);
  assert.deepEqual(fields.headers,[]);
  assert.equal(fields.format,"json");
  assert.deepEqual(JSON.parse(fields.body),{title:null});
});

import {resolveRequest} from "../src/domain/apiLibrary.ts";
test("imported headers and query names stay out of requests until enabled",()=>{
  const parameters=["X-Trace","x-trace","Authorization","X-Api-Key","Cookie","X-Forwarded-Host","X-HTTP-Method-Override"]
    .map(name=>({name,in:"header"}));
  parameters.push({name:"page",in:"query"});
  const doc=preview({"/search":{get:{parameters,requestBody:{content:{"application/json":{schema:{properties:{foo:{}}}}}}}}});
  const op=doc.operations[0];
  const template={...operationDraft(doc.origin,op,[]),...operationFields(op),auth:null,id:"test"};
  assert.equal(template.format,"none");
  assert.deepEqual(template.headers,[["x-trace",""]]);
  const draft=resolveRequest(template);
  assert.deepEqual(draft.headers,[]);
  assert.deepEqual(draft.params,[]);
  const enabled=resolveRequest({...template,disabledParams:[],params:[["page","3"]]});
  assert.deepEqual(enabled.params,[["page","3"]]);
});

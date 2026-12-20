import test from "node:test";
import assert from "node:assert/strict";
import { emptyChecks, evaluateChecks } from "../src/domain/responseChecks.ts";

const reply = {status:201, ms:30, headers:[["Content-Type","application/json"]],
  body: JSON.stringify({"a/b":[{"~key":false}]})};
const checks = {status:"201", milliseconds:"30", header:"content-type", pointer:"/a~1b/0/~0key", expected:"false"};
const run = (rules, data = reply) => evaluateChecks(data,rules).map(o=>o.passed);

test("independent HTTP checks handle thresholds, escaped keys and typed equality", () => {
  assert.deepEqual(run(emptyChecks),[]);
  assert.deepEqual(run(checks),[true,true,true,true]);
  assert.deepEqual(run({...checks,status:"200",milliseconds:"29",header:"Location",expected:'"false"'}),[false,false,false,false]);
});

test("missing and inherited paths, invalid scalars and incomplete responses fail closed", () => {
  const rules = {...emptyChecks,expected:"null"};
  assert.deepEqual(run(rules,{body:"null"}),[true]);
  for (const pointer of ["/missing","/__proto__","/a~1b/length","/a~1b/00","/~2","invalid"])
    assert.deepEqual(run({...rules,pointer}),[false]);
  for (const data of [{body:"null",binary:true},{body:"null",truncated:true},{body:"{"}])
    assert.deepEqual(run(rules,data),[false]);
  assert.deepEqual(run({...rules,expected:"{}"},{body:"{}"}),[false]);
});

import { executeRun, planRun } from "../src/domain/collectionRun.ts";
import { serialize, exportData, importData, templateOf } from "../src/domain/apiLibrary.ts";
import { demoLibrary } from "../src/demo/requests.ts";

test("checks survive editing, workspace persistence and StackLab interchange", () => {
  const lib = demoLibrary();
  lib.requests[0].checks = checks;
  assert.deepEqual(templateOf(JSON.parse(serialize(lib)).requests[0]).checks,checks);
  assert.deepEqual(importData(exportData(lib,"orders")).requests[0].checks,checks);
  lib.requests[0].checks = {...checks,pointer:"/token"};
  assert.throws(()=>serialize(lib),/credential/);
  lib.requests[0].checks = {...checks,status:201};
  assert.throws(()=>serialize(lib),/checks/);
});

function steps() {
  return demoLibrary().requests.slice(0,2).map(({target,...request})=>({
    request,values:{order_id:"@/order/id"}
  }));
}
const response = {status:200,ms:4,headers:[],body:'{"order":{"id":"private-235"}}'};
async function runSteps(items,send,controller=new AbortController()) {
  const rows = [];
  await executeRun(planRun(items,undefined,[]),send,controller.signal,r=>rows.push(r));
  return rows;
}
test("collection runs in selected order, chains JSON and excludes values from reports",async()=>{
  const urls = [];
  const items = steps();
  items[1].request.checks = {...emptyChecks,status:"404"};
  const rows = await runSteps(items,async d=>{
    urls.push(d.url);
    return {...response,status:urls.length===2?404:200};
  });
  assert.deepEqual(rows.map(r=>r.result),["Passed","Passed"]);
  assert.ok(urls[1].endsWith("/orders/private-235"));
  assert.doesNotMatch(JSON.stringify(rows),/private|orders|127\.0/);
});
test("runner stops on failures, cancellation, unsafe paths and cross-origin links",async()=>{
  const items=steps();
  const aborted=new AbortController();
  assert.deepEqual((await runSteps(items,async()=>{aborted.abort();return response},aborted)).map(r=>r.result),["Cancelled"]);
  assert.deepEqual((await runSteps(items,async()=>({...response,status:404}))).map(r=>r.result),["Failed"]);
  for (const body of ['{"order":{"id":".."}}','{}','invalid']) {
    let calls=0;
    const rows=await runSteps(items,async()=>{calls++;return {...response,body}});
    assert.equal(calls,1);
    assert.equal(rows[1].result,"Invalid path");
  }
  items[1].request.url="https://other.test/{order_id}";
  assert.throws(()=>planRun(items,undefined,[]),/same origin/);
});

import { checkProblem } from "../src/domain/responseChecks.ts";
import { compareResponses } from "../src/domain/responseDiff.ts";

test("runner checks assertions before sending and skips failed dependencies only",async()=>{
  const items=steps();
  for(const bad of [{status:"999"},{milliseconds:"-1"},{pointer:"/missing"},{expected:"[]"},
    {expected:"9007199254740993"},{header:"Authorization: value"}]){
    items[0].request.checks={...emptyChecks,...bad};
    assert.ok(checkProblem(items[0].request.checks));
    assert.throws(()=>planRun(items,undefined,[]));
  }
  items[0].request.checks=checks;
  items.push(...steps());
  const rows=[];
  let calls=0;
  await executeRun(planRun(items,undefined,[]),async()=>{calls++;return response},
    new AbortController().signal,row=>rows.push(row),true);
  assert.equal(calls,3);
  assert.deepEqual(rows.map(row=>row.result),["Failed","Skipped","Passed","Passed"]);
  assert.doesNotMatch(JSON.stringify(rows),/private-235|~key|content-type/i);
});

test("response comparison ignores JSON key order and header casing and preserves types",()=>{
  const a={...reply,headers:[["X-ID","1"],["Set-Cookie","private-a"]],body:'{"a/b":{"~":[0,true]},"gone":null}'};
  const b={...a,headers:[["x-id","1"],["set-cookie","private-b"]],body:'{"added":false,"a/b":{"~":["0",true]}}'};
  const diff=compareResponses(a,b);
  assert.equal(diff.mode,"JSON");
  assert.deepEqual(diff.changes.map(row=>row.field),["/a~1b/~0/0","/gone","/added"]);
  assert.equal(diff.headerChanges.length,1);
  assert.doesNotMatch(JSON.stringify(diff),/private-/);
  assert.deepEqual(compareResponses(a,{...a,body:'{"gone":null,"a/b":{"~":[0,true]}}'}).changes,[]);
});

test("diff bounds large changes and does not report partial data as equal",()=>{
  const diff=(a,b)=>compareResponses({...reply,body:a},{...reply,body:b});
  assert.equal(diff('{"x":1,"x":2}','{"x":2}').mode,"Text");
  assert.equal(diff("9007199254740993","9007199254740992").changes.length,1);
  assert.equal(diff("a\nb","a\nc").changes[0].field,"Line 2");
  assert.equal(diff("[]",JSON.stringify(Array(101).fill(null))).limited,true);
  for(const flag of ["binary","truncated"])
    assert.equal(compareResponses(reply,{...reply,[flag]:true}).mode,"Unavailable");
});

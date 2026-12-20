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

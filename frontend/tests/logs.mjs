import assert from "node:assert/strict";
import test from "node:test";
import {correlate, filterLogs, logDocument, snapshotLogs} from "../src/domain/logs.ts";

test("separate concurrent requests and allow explicit return to the time window",()=>{
  const a=crypto.randomUUID(), b=crypto.randomUUID();
  const lines=[
    "10:01:02 INFO GET /orders 200 X-Request-ID="+a+" [stdout]",
    "10:01:02 ERROR GET /orders 500 X-Request-ID="+b+" [stderr]",
    "10:01:02 WARN retry "+b+" [stderr]",
  ];
  assert.deepEqual(correlate(lines,b),{count:1,exact:true,lines:[lines[1]]});
  assert.deepEqual(correlate(lines,b,true),{count:1,exact:false,lines});
  assert.deepEqual(correlate(lines,crypto.randomUUID()),{count:0,exact:false,lines});
  assert.equal(correlate(lines).exact,false);
  assert.deepEqual(filterLogs(correlate(lines,b).lines,"","stdout",""),[]);
});

test("level, stream and text filters combine without treating stderr as an error",()=>{
  const lines=["2026-12-20T12:00:00.002Z [WARNING] Slow API [stderr]",
    "DEBUG: worker [stdout]","FATAL stopped [stderr]","other [stderr]"];
  assert.deepEqual(filterLogs(lines," slow ","stderr","warn"),[lines[0]]);
  assert.deepEqual(filterLogs(lines,"","","debug"),[lines[1]]);
  assert.deepEqual(filterLogs(lines,"","","error"),[lines[2]]);
  assert.deepEqual(filterLogs(lines,"","","unknown"),[lines[3]]);
});

test("filtered log exports freeze the preview and redact common sensitive values",()=>{
  const lines=['INFO start','GET /orders?q=PRIVATE HTTP/1.1','Authorization: Bearer PRIVATE',
    'Cookie: sid=PRIVATE','{"password":"PRIVATE data"}','X-API-Key: PRIVATE',
    'postgres://user:PRIVATE@localhost/db','-----BEGIN RSA PRIVATE KEY-----','PRIVATE','-----END RSA PRIVATE KEY-----'];
  const {safe,hidden}=snapshotLogs(lines);
  lines.push('later');
  assert.equal(hidden,8);
  assert.equal(safe[1],"GET /orders?[REDACTED] HTTP/1.1");
  for(const format of ["txt","json"]){
    const result=logDocument(safe,format);
    assert.doesNotMatch(result.document,/PRIVATE|later/);
    assert.equal(result.tooLarge,false);
    assert.deepEqual(JSON.parse(result.document).lines,safe);
    assert.equal(result.preview,format==="json"?result.document:safe.join("\n"));
  }
  assert.ok(logDocument(["界".repeat(1500000)],"txt").tooLarge);
});

test("levels and UTC times are read from Podman stamps with a local offset", async ()=>{
  const {parseLog}=await import("../src/domain/logs.ts");
  const podman="2026-12-17T19:56:35.411529000+07:00 ERROR keystore missing [stderr]";
  assert.deepEqual(parseLog(podman),{time:"12:56:35.411529000",name:"ERROR",severity:"error",message:"keystore missing"});
  assert.equal(parseLog("2026-12-31T20:00:00-0500 WARN late [stdout]").time,"01:00:00");
  assert.equal(parseLog("2026-12-17T12:56:35.4Z INFO ok [stdout]").time,"12:56:35.4");
  assert.deepEqual(filterLogs([podman,"2026-12-17T19:56:35+07:00 INFO fine [stdout]"],"","","error"),[podman]);
});

test("levels are found after a program's own timestamp", async ()=>{
  const {parseLog}=await import("../src/domain/logs.ts");
  const at="2026-12-17T12:56:35.411Z ";
  const kafka=parseLog(at+"[2026-12-17 12:56:35,377] ERROR keystore missing [stderr]");
  assert.deepEqual([kafka.severity,kafka.message],["error","[2026-12-17 12:56:35,377] keystore missing"]);
  assert.equal(parseLog(at+"[2026-12-17 12:56:34,691] WARN [RaftManager id=1] retry [stderr]").severity,"warn");
  assert.equal(parseLog(at+"2026-12-17T12:56:50.310Z ERROR 1 --- [main] boom [stderr]").severity,"error");
  assert.equal(parseLog(at+"2026-12-22 03:44:09.633 UTC [48] FATAL:  role \"root\" does not exist [stderr]").severity,"error");
  assert.equal(parseLog(at+"2026-12-22 03:44:09.633 UTC [53] LOG:  starting PostgreSQL [stderr]").severity,"info");
  assert.deepEqual(parseLog(at+"log rotated [stdout]"),{time:"12:56:35.411",name:undefined,severity:"unknown",message:"log rotated"});
  assert.equal(parseLog(at+"no ERROR here [stdout]").severity,"unknown");
  assert.equal(parseLog("plain text").message,"plain text");
});

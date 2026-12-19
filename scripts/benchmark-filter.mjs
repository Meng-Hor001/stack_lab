import {matches} from "../frontend/src/domain/containers.ts";
import {performance} from "node:perf_hooks";
import {platform,arch} from "node:os";
import assert from "node:assert/strict";

const rows=Array.from({length:100},(_,i)=>({
  id:i.toString(16).padStart(64,"0"),name:"orders-"+i,image:"orders:local",
  compose_project:"sample",compose_service:"api",state:i%2?"exited":"running",
  networks:["sample_default"],ports:[{host:String(18000+i),ip:"127.0.0.1",target:"8000/tcp"}],
}));
const samples=[];
for(let i=0;i<120;i++) {
  const start=performance.now();
  const filtered=rows.filter(row=>matches(row,"18099","","local","Docker"));
  const elapsed=performance.now()-start;
  assert.equal(filtered.length,1);
  if(i>=20)samples.push(elapsed);
}
samples.sort((a,b)=>a-b);
console.log(JSON.stringify({platform:platform(),arch:arch(),node:process.version,mode:"synthetic filter only",
  rows:rows.length,samples:samples.length,p95_ms:samples[94]}));

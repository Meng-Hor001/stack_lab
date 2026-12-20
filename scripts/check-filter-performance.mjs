import {matches} from "../frontend/src/domain/containers.ts";
import assert from "node:assert/strict";
for(const size of [100,1000]) {
  const rows=Array.from({length:size},(_,i)=>({id:String(i),name:"service-"+i,image:"example",networks:["default"],ports:[{host:String(i),target:"80/tcp",ip:"127.0.0.1"}]}));
  const samples=[];
  for(let i=0;i<220;i++) {
    const begin=performance.now();
    const filtered=rows.filter(row=>matches(row,"service-9","","local","Docker"));
    const elapsed=performance.now()-begin;
    assert.equal(filtered.length,size===100?11:111);
    if(i>=20) samples.push(elapsed);
  }
  console.log(size,"rows, filter p95",samples.sort((a,b)=>a-b)[189].toFixed(3),"ms");
}

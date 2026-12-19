import test from "node:test";
import assert from "node:assert/strict";
import {timeline} from "../src/domain/diagnostics.ts";
test("timeline scopes by full ID, marks gaps and excludes untrusted text",()=>{
  const row={id:"private",name:"private",networks:["private"]};
  const entry={method:"GET",container:"private",start:5000,ms:100,status:404,origin:"private",path:"private"};
  const {report}=timeline(row,[{action:"start",time:4},{action:"private",time:5},{action:"die",time:7}],
    [entry,{...entry,container:"other"},{...entry,method:"private"}],entry);
  assert.deepEqual(report.entries.map(e=>e.at),[5000,4000]);
  assert.equal(report.observedNetworkCount,1);
  assert.match(report.correlation,/Approximate/);
  assert.doesNotMatch(JSON.stringify(report),/private/);
});

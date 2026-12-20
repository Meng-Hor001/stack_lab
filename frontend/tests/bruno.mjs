import {createRequire} from "node:module";
const schema=process.env.BRUNO_SCHEMA_PATH && createRequire(import.meta.url)(process.env.BRUNO_SCHEMA_PATH).collectionSchema;
import assert from "node:assert/strict";
import test from "node:test";
import {readBruno,writeBruno} from "../src/domain/bruno.ts";
const req={name:"Order",id:"one",group:"folder",method:"POST",url:"{{base}}/orders",
  params:[["id","1"],["id","2"]],disabledParams:[1],headers:[["X-Test","abc"],["X-Test","xyz"]],disabledHeaders:[0]};
const lib={groups:[{id:"root",name:"API",parent:""},{id:"folder",name:"Orders",parent:"root"}],
  environments:[{name:"secret",variables:[{value:"sensitive"}]}]};
test("Bruno v1 round-trips folders, ordered pairs, switches and body modes",()=>{
  for(const data of [{format:"raw",body:"raw"},{format:"json",body:'{"id":1}'},{format:"none",body:""},
    {format:"form",body:"",form:[["key","v"]],disabledForm:[0]}]){
    const raw=writeBruno({...lib,requests:[{...req,...data}]},"root");
    assert.deepEqual(Object.keys(JSON.parse(raw).items[0].items[0].request.params[0]).sort(),["enabled","name","uid","value"]);
    if (process.env.BRUNO_SCHEMA_PATH) schema.validateSync(JSON.parse(raw),{strict:true,abortEarly:false});
    assert.doesNotMatch(raw,/sensitive/);
    const parsed=readBruno(raw);
    assert.equal(parsed.groups[1].name,"Orders");
    assert.deepEqual({...parsed.requests[0],id:"one",group:"folder"},{...req,...data});
  }
});
test("Bruno skips auth and scripts and rejects credential values",()=>{
  const input=JSON.parse(writeBruno({...lib,requests:[{...req,format:"none",body:""}]},"root"));
  const r=input.items[0].items[0].request;
  r.auth={mode:"bearer",bearer:{token:"secret-value"}};
  r.script={req:"secret-value"};
  input.items.push({type:"js",fileContent:"secret-value"});
  const parsed=readBruno(JSON.stringify(input));
  assert.ok(parsed.skipped.length);
  assert.doesNotMatch(JSON.stringify(parsed),/secret-value/);
  r.headers.push({name:"Authorization",value:"dont-save"});
  assert.throws(()=>readBruno(JSON.stringify(input)));
  assert.throws(()=>writeBruno({...lib,requests:[{...req,format:"json",body:'{"password":"p"}'}]},"root"));
});

test("legacy typed Bruno query fields remain readable, path fields require conversion",()=>{
  const input=JSON.parse(writeBruno({...lib,requests:[{...req,format:"none",body:""}]},"root"));
  const parameter=input.items[0].items[0].request.params[0];
  parameter.type="query";
  assert.deepEqual(readBruno(JSON.stringify(input)).requests[0].params,req.params);
  parameter.type="path";
  assert.throws(()=>readBruno(JSON.stringify(input)),/path parameters/);
});

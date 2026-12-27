import test from "node:test";
import assert from "node:assert/strict";
import { copyable, copyProgress } from "../src/domain/copyProgress.ts";
import { idleMinutes } from "../src/domain/idle.ts";
import { readDrafts, writeDrafts } from "../src/domain/openTabs.ts";
import { resolveRequest } from "../src/domain/apiLibrary.ts";
import { emptyChecks } from "../src/domain/responseChecks.ts";

test("copy progress names the container of a project", () => {
  assert.equal(copyProgress([0,0,0],["web","db"]),"Review the summary…");
  assert.equal(copyProgress([1,0,0],["web","db"]),"web: Saving the container files…");
  assert.equal(copyProgress([14,5242880,10485760],["web","db"]),"db: Copying volume data… 5.0 MiB · 50%");
  assert.equal(copyProgress([4,5242880,0],["web"]),"Copying volume data… 5.0 MiB");
});

test("a project is copied only when everything is stopped", () => {
  assert.ok(copyable([{state:"exited"},{state:"created"}]));
  for (const state of ["running","paused","restarting"]) assert.ok(!copyable([{state:"exited"},{state}]));
  assert.ok(!copyable([]) && !copyable(Array(51).fill({state:"exited"})));
});

test("only uninterrupted quiet minutes count", () => {
  const quiet = {running:true,busy:false,used:false};
  assert.equal(idleMinutes(4,quiet),5);
  for (const change of [{running:false},{busy:true},{used:true}]) assert.equal(idleMinutes(4,{...quiet,...change}),0);
});

test("Streams and gRPC drafts reach the disk without credentials", () => {
  const rpc = {address:"localhost:50051",method:"shop.Orders/Get",message:'{"id":1,"password":"hunter2"}',plain:true,schema:{source:"syntax",methods:["shop.Orders/Get"]}};
  const stream = {url:"wss://me:hunter2@host.test/chat?room=1&token=hunter2",message:'{"token":"hunter2","text":"hi"}'};
  const saved = writeDrafts({stream,rpc});
  assert.ok(!saved.includes("hunter2"),saved);
  const back = readDrafts(saved);
  assert.deepEqual([back.rpc.address,back.rpc.method,back.rpc.plain,back.rpc.schema.methods.length],["localhost:50051","shop.Orders/Get",true,1]);
  assert.match(back.rpc.message,/"id":1/);
  assert.match(back.stream.url,/^wss:\/\/host\.test\/chat\?room=1&token=$/);
  assert.match(back.stream.message,/"text":"hi"/);
  for (const damaged of [null,"","[","null","1",'{"rpc":{"schema":{"methods":5}}}']) assert.doesNotThrow(() => readDrafts(damaged));
});

test("redirect checks see the redirect itself", () => {
  const base = {id:"a",auth:null,method:"GET",url:"http://localhost/",params:[],headers:[],format:"none",body:""};
  assert.equal(resolveRequest(base).redirects,true);
  assert.equal(resolveRequest({...base,checks:{...emptyChecks,status:"200"}}).redirects,true);
  assert.equal(resolveRequest({...base,checks:{...emptyChecks,status:"302"}}).redirects,false);
  assert.equal(resolveRequest({...base,checks:{...emptyChecks,header:"Location"}}).redirects,false);
});

test("uploads keep their files through saving, sharing and other formats", async () => {
  const { readCurl, writeCode } = await import("../src/domain/curl.ts");
  const { templateOf, validate, emptyLibrary, exportData, importData, serialize } = await import("../src/domain/apiLibrary.ts");
  const { readPostman, writePostman } = await import("../src/domain/postman.ts");
  const { readBruno, writeBruno } = await import("../src/domain/bruno.ts");
  const { readTabs, writeTabs } = await import("../src/domain/openTabs.ts");
  const file = {field:"photo",name:"me.png",size:12,id:"6f9619ff-8b86-d011-b42d-00cf4fc964ff"};
  const template = templateOf({method:"POST",url:"http://localhost:8080/up",params:[],headers:[],format:"multipart",body:"old",form:[["note","hi"],["",""]],files:[file]});
  assert.deepEqual([template.form,template.files,template.body],[[["note","hi"]],[file],""]);
  const sent = resolveRequest({...template,id:"a",auth:null},undefined,true);
  assert.deepEqual([sent.form,sent.files[0].id,sent.format],[[["note","hi"]],file.id,"multipart"]);
  const unpicked = {...template,files:[{field:"photo",name:"me.png"}]};
  assert.throws(() => resolveRequest({...unpicked,id:"a",auth:null},undefined,true),/Choose me\.png in Body/);
  assert.throws(() => resolveRequest({...template,form:[],files:[],id:"a",auth:null}),/Add a field or a file/);
  assert.throws(() => resolveRequest({...template,form:[["a=b","c"]],id:"a",auth:null}),/equals sign/);

  const library = {...emptyLibrary(),groups:[{id:"g",name:"Shop",parent:""}],requests:[{...template,id:"r",name:"Upload",group:"g"}]};
  assert.ok(serialize(library).includes(file.id),"saved requests keep working on this computer");
  const shared = exportData(library,"g");
  assert.ok(!shared.includes(file.id) && shared.includes("me.png"));
  assert.deepEqual(importData(shared).requests[0].files,[{field:"photo",name:"me.png"}]);
  assert.throws(() => validate({...library,requests:[{...library.requests[0],files:Array(21).fill(file)}]}),/20 files/);
  assert.equal(readTabs(writeTabs([{template,origin:"http://localhost:8080",values:{}}]))[0].template.files[0].id,file.id);
  for (const [write,read] of [[writePostman,readPostman],[writeBruno,readBruno]]) {
    const [back] = read(write(library,"g")).requests;
    assert.deepEqual([back.format,back.form,back.files],["multipart",[["note","hi"]],[{field:"photo",name:"me.png"}]]);
  }

  const pasted = readCurl(`curl http://localhost:8080/up -F note=hi -F 'photo=@"/home/me/a, b.png";type=image/png' --form-string 'raw=@x'`);
  assert.deepEqual([pasted.template.method,pasted.template.format,pasted.template.form,pasted.template.files],
    ["POST","multipart",[["note","hi"],["raw","@x"]],[{field:"photo",name:"a, b.png"}]]);
  assert.match(pasted.notes.join(),/Choose the files again/);
  assert.throws(() => readCurl("curl http://localhost/ -F a=b -d c=d"),/mixes/);
  assert.throws(() => readCurl("curl http://localhost/ -F 'a=<secret.txt'"),/reads a field from a file/);
  assert.match(writeCode("cURL",sent),/--form-string 'note=hi'.*-F 'photo=@"me\.png"'/s);
  assert.match(writeCode("JavaScript",sent),/new FormData.*body: form/s);
  assert.match(writeCode("Python",sent),/files=\[.*open\("me\.png", "rb"\)/s);
});

test("container alerts tell each problem once and group many", async () => {
  const { describe, fresh } = await import("../src/domain/alerts.ts");
  const seen = new Map(), minute = 60000;
  const problem = (kind, code = null, id = "a") => ({id,name:"orders",kind,code});
  const ask = (list, at) => fresh(list,"native",seen,at).map(p => p.kind);
  assert.deepEqual(ask([problem("stopped",1)],0),["stopped"]);
  assert.deepEqual(ask([problem("stopped",1)],minute),["stopped"],"a second crash is news");
  assert.deepEqual(ask([problem("restarting",1),problem("unhealthy")],minute),["restarting","unhealthy"]);
  for (let at = 2; at < 40; at++) assert.deepEqual(ask([problem("restarting",1),problem("unhealthy")],at*minute),[]);
  assert.deepEqual(ask([problem("healthy")],40*minute),[]);
  assert.deepEqual(ask([problem("unhealthy")],41*minute),["unhealthy"],"it recovered in between");
  assert.deepEqual(ask([problem("restarting",1)],60*minute),["restarting"]);
  assert.deepEqual(fresh([problem("restarting",1)],"local",seen,60*minute).length,1,"another engine");
  assert.deepEqual(describe([problem("stopped"),problem("stopped",3)]),
    [{title:"orders stopped",detail:"It ran out of memory"},{title:"orders stopped",detail:"It failed with exit code 3"}]);
  assert.deepEqual(describe([1,2,3,4].map(n => problem("stopped",1,String(n)))),[{title:"4 containers have a problem",detail:"orders, orders, orders and 1 more"}]);
});

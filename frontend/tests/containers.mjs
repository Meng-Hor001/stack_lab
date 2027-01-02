import assert from "node:assert/strict";
import test from "node:test";
globalThis.window = { location: { search: "?demo=1" } };
const { create, change, matches, inventory } =
  await import("../src/inventory.ts");
test("demo filtering and container lifecycle", async () => {
  const rows = (await inventory()).rows;
  assert.equal(rows.length, 6);
  for (const key of ["18080", "stacklab-qa", "8f2c", "fixture", "Local Docker"])
    assert(matches(rows[0], key, "running", "Local Docker"));
  await assert.rejects(change(rows[0], "remove"));
  const d = { name: "temp", image: "postgres:16", host: 18080, target: 8080 };
  await assert.rejects(create(d));
  d.host = 19534;
  const id = await create(d);
  await assert.rejects(create(d));
  const row = async () => (await inventory()).rows.find((r) => r.id === id);
  assert.equal((await row()).state, "created");
  for (const action of ["start", "restart", "stop", "remove"])
    await change(await row(), action);
  assert.equal(await row(), undefined);
});

test("read-back uses full identity even when a name is reused", async () => {
  const { confirmed } = await import("../src/inventory.ts");
  const { rows } = await inventory();
  const old = rows[0];
  const replacement = { ...old, id: "f".repeat(64) };
  assert(!confirmed([replacement], old.id, "start"));
  assert(confirmed([replacement], old.id, "remove"));
  assert(!confirmed(rows, old.id, "remove"));
  assert(!confirmed(rows, old.id, "stop"));
  assert(!confirmed(rows, old.id, "restart", old.started));
  assert(!confirmed([{ ...old, started: undefined }], old.id, "restart", old.started));
  await change(old, "restart");
  const updated = (await inventory()).rows;
  assert(confirmed(updated, old.id, "restart", old.started));
  assert(!confirmed(updated, old.id, "restart"));
  const { resetDemo } = await import("../src/inventory.ts");
  resetDemo();
});

test("create dialog detects name and TCP conflicts and reset restores fixtures", async () => {
  const { checkConflicts, resetDemo } = await import("../src/inventory.ts");
  const before = await inventory();
  assert.match(checkConflicts(before.rows, " orders-db ", ""), /name/);
  assert.match(checkConflicts(before.rows, "fixture-check", "18080"), /18080/);
  assert.equal(checkConflicts(before.rows, "fixture-check", "18082"), "");
  await change(before.rows[0], "stop");
  await create({name:"fixture-check", image:before.images[0], host:18082, target:8000});
  assert.equal((await inventory()).rows.length, 7);
  resetDemo();
  assert.deepEqual(await inventory(), before);
});

test("health checks use only eligible bindings", async () => {
  const { healthPort } = await import("../src/domain/containers.ts");
  const port = { ip: "127.0.0.1", host: "8080", target: "80/tcp" };
  for (const invalid of [{ip:"::"}, {ip:"10.0.0.1"}, {target:"80/udp"}, {target:"0/tcp"},
    {host:"0"}, {host:"65536"}, {host:"08080"}, {host:"+8080"}]) {
    assert.equal(healthPort({...port, ...invalid}), false);
  }
});

test("Overview health filter is independent of lifecycle state", async () => {
  const row = (await inventory()).rows[0];
  assert(matches({ ...row, health:"unhealthy", state:"running" }, "", "unhealthy", "demo"));
  assert(!matches({ ...row, health:"healthy" }, "", "unhealthy", "demo"));
  assert(!matches({ ...row, health:"No health check" }, "", "unhealthy", "demo"));
});

test("named volumes and environment settings reject ambiguous input", async () => {
  const { advancedOptions, removable } = await import("../src/domain/containers.ts");
  const config = advancedOptions("NAME=a=b\nMODE=dev","app-data:/data\nsettings:/config:ro");
  assert.deepEqual(config.environment,["NAME=a=b","MODE=dev"]);
  assert.equal(config.volumes[1].readonly,true);
  for (const bad of ["/tmp:/data","cache:/../root","cache:/data:bad","one:/data\ntwo:/data"])
    assert.throws(() => advancedOptions("",bad));
  assert.throws(() => advancedOptions("NAME=x\nNAME=y",""));
  for (const state of ["running","paused","restarting"]) assert(!removable({state}));
  for (const state of ["created","exited","dead"]) assert(removable({state}));
  const id = await create({name:"volume-check", image:"postgres:16", host:null, target:null, ...config});
  const row = (await inventory()).rows.find(r=>r.id===id);
  assert.match(row.mounts[1], /read-only/);
  await change(row,"remove");
});

test("Compose actions separate running and removable members", async () => {
  const { batchTargets } = await import("../src/domain/containers.ts");
  const rows = ["running","exited","created","running","exited","exited","exited"].map((state,id)=>({state,id}));
  assert.deepEqual(batchTargets(rows,"stop").map(r=>r.id), [0,3]);
  assert.deepEqual(batchTargets(rows,"remove").map(r=>r.id), [1,2,4,5,6]);
  assert.deepEqual(batchTargets([rows[0]],"remove"), []);
  assert.deepEqual(batchTargets([...rows,{state:"dead",id:7}],"start").map(r=>r.id), [1,2,4,5,6]);
});

test("batches stay within one engine", async () => {
  const { engineBatches } = await import("../src/domain/containers.ts");
  const row = (engine, id) => ({ id, runtime:{engine,server:engine} });
  assert.deepEqual(engineBatches([row("native",1),row("local",2),row("native",3)]).map(b => b.map(r => r.id)), [[1,3],[2]]);
  assert.deepEqual(engineBatches(Array.from({length:120},(_,i) => row("local",i))).map(b => b.length), [50,50,20]);
});

test("duplicate names avoid collisions and fit Docker limits",async()=>{
  const {duplicateName}=await import("../src/domain/containers.ts");
  assert.equal(duplicateName("worker",[{name:"worker-copy"},{name:"worker-copy-2"}]),"worker-copy-3");
  assert.ok(duplicateName("x".repeat(128),[]).length<=128);
});

test("multiple bindings and resource edits preserve unchanged settings",async()=>{
  const { readPorts,readLimits,configure }=await import("../src/inventory.ts");
  const form=new FormData();
  for(const protocol of ["tcp","udp"]){
    form.append("host","17553");
    form.append("target","53");
    form.append("protocol",protocol);
  }
  form.set("cpu","0.375");
  form.set("memory","128");
  form.set("restart","on-failure");
  form.set("retries","4");
  const limits=readLimits(form);
  assert.deepEqual(limits,{cpu:375,memory:128,restart:"on-failure:4"});
  const id=await create({name:"dns-test",image:"postgres:16",ports:readPorts(form),limits});
  const row=async()=>(await inventory()).rows.find(r=>r.id===id);
  assert.deepEqual((await row()).ports.map(p=>p.target),["53/tcp","53/udp"]);
  form.set("cpu","");
  form.set("memory","96");
  const changes=readLimits(form,limits);
  assert.deepEqual(changes,{memory:96});
  await configure({source:{id},changes});
  assert.deepEqual((await row()).limits,{...limits,memory:96});
  await change(await row(),"remove");
  form.set("protocol","tcp");
  form.append("protocol","tcp");
  assert.throws(()=>readPorts(form),/Duplicate/);
});

test("container controls, settings and timeline",async()=>{
  const {configure,readExtras,readLimits}=await import("../src/inventory.ts");
  const form=new FormData();
  for(const [k,v] of Object.entries({affinity:"0,2-3",memory:"64",swap:"128",pids:"30",binds:"/tmp/project:/app",labels:"stage=test",probe:"true",interval:"5",timeout:"3",grace:"1",healthRetries:"2",restart:"on-failure",retries:"7"})) form.set(k,v);
  assert.deepEqual(readLimits(form),{affinity:"0,2-3",pids:30,memory:64,swap:128,restart:"on-failure:7"});
  const extra=readExtras(form);
  assert.deepEqual(extra.binds,[{name:"/tmp/project",destination:"/app",readonly:true}]);
  assert.equal(extra.probe.interval,5);
  assert.equal(extra.probe.retries,2);
  const id=await create({name:"controls-test",image:"postgres:16",environment:["MODE=test"],...extra});
  const row=async()=>(await inventory()).rows.find(r=>r.id===id);
  const control=(operation,new_name)=>configure({source:{id},changes:{},operation,new_name});
  await control("rename","controls-new");
  assert.equal((await row()).name,"controls-new");
  await change(await row(),"start");
  await control("pause");
  assert.equal((await row()).state,"paused");
  await control("resume");
  assert.equal((await row()).state,"running");
  assert.deepEqual((await control("settings")).environment,["MODE=test"]);
  assert.deepEqual((await control("events")).map(e=>e.action),["resume","pause","start","rename","create"]);
  await change(await row(),"stop");
  await change(await row(),"remove");
});

test("isolated edits respect existing memory and swap limits",async()=>{
  const {readLimits}=await import("../src/inventory.ts");
  const previous={memory:96,swap:128,pids:32,affinity:"0"};
  for(const [key,value,expected] of [["swap","96",96],["pids","48",48],["affinity","1","1"]]){
    const form=new FormData();
    form.set(key,value);
    assert.deepEqual(readLimits(form,previous),{[key]:expected});
  }
  const form=new FormData();
  form.set("memory","160");
  assert.throws(()=>readLimits(form,previous),/swap/);
  form.set("swap","192");
  assert.deepEqual(readLimits(form,previous),{memory:160,swap:192});
});

test("an edited container can keep its own name and port, but not take another's",async()=>{
  const {checkConflicts}=await import("../src/domain/containers.ts");
  const source={id:"source",name:"original",state:"exited",ports:[{host:"18080",ip:"127.0.0.1",target:"80/tcp"}]};
  const check=(rows,name="copy",protocol="tcp")=>checkConflicts(rows,name,"18080",undefined,protocol,source);
  assert.equal(check([{...source}]),"");
  assert.equal(check([{...source,state:"running"}],"original"),"");
  assert.match(check([source,{...source,id:"other",ports:[]}],"original"),/name/);
  assert.match(check([source,{...source,id:"other"}]),/18080/);
  assert.equal(check([{...source,state:"running"}],"copy","udp"),"");
});

test("demo edits keep the name, volumes and state, and reject stale or conflicting ones",async()=>{
  const {demoInventory}=await import("../src/demo/containers.ts");
  const demo=demoInventory();
  const original={name:"source",image:"postgres:16",ports:[{host:19001,target:5432,protocol:"tcp"}],environment:["MODE=old"],
    volumes:[{name:"data",destination:"/data",readonly:false}]};
  const id=await demo.create(original);
  const read=async key=>(await demo.inventory()).rows.find(r=>r.id===key);
  await demo.change(await read(id),"start");
  const target=async key=>{const row=await read(key);return {source:{id:key},name:row.name,state:row.state,started:row.started??"",changes:{}}};
  const stale=await target(id);
  const shown=await demo.configure({...stale,operation:"settings"});
  assert.deepEqual(shown.ports,original.ports);
  assert.deepEqual(shown.kept.mounts,["data → /data"]);
  const draft={...original,volumes:[],ports:[{host:19002,target:5432,protocol:"tcp"}],environment:["MODE=new"]};
  await assert.rejects(demo.edit(stale,{...draft,name:"stacklab-qa-api"}),/name/);
  await assert.rejects(demo.edit(stale,{...draft,ports:[{host:18080,target:80,protocol:"tcp"}]}),/port/);
  assert.equal((await read(id)).state,"running");
  const {id:next,kept}=await demo.edit(stale,draft);
  assert.equal(kept,null);
  assert.equal(await read(id),undefined);
  const made=await read(next);
  assert.deepEqual([made.name,made.state,made.ports[0].host],["source","running","19002"]);
  const after=await demo.configure({...await target(next),operation:"settings"});
  assert.deepEqual([after.environment,after.kept.mounts],[["MODE=new"],["data → /data"]]);
  await assert.rejects(demo.edit(stale,draft),/no longer exists/);
});

test("an edit sends untouched fields exactly as they were",async()=>{
  const {readEdit}=await import("../src/domain/containers.ts");
  const before={environment:["A=1 ","lower-case=x"],labels:["app/name=shop"],command:["-c",""],entrypoint:"/bin/sh",workdir:"/",
    ports:[{host:80,target:80,protocol:"tcp"}]};
  const form=new FormData();
  for(const key of ["environment","labels","command"]) form.set(key,before[key].join("\r\n"));
  form.set("entrypoint","/bin/sh");form.set("workdir","/");
  form.set("host","80");form.set("target","80");form.set("protocol","tcp");
  const same=readEdit(form,before);
  for(const key of Object.keys(before)) assert.deepEqual(same[key],before[key],key);
  form.set("environment","A=2");form.set("command","-c\necho hi\n");
  const changed=readEdit(form,before);
  assert.deepEqual([changed.environment,changed.command],[["A=2"],["-c","echo hi"]]);
  form.set("environment","");
  assert.deepEqual(readEdit(form,before).environment,[]);
});

test("drive letters do not split Windows mount sources",async()=>{
  const {readExtras}=await import("../src/domain/containers.ts");
  const form=new FormData();
  form.set("binds","C:\\Projects\\my app:/work\nD:/data:/data:rw");
  assert.deepEqual(readExtras(form).binds,[
    {name:"C:\\Projects\\my app",destination:"/work",readonly:true},
    {name:"D:/data",destination:"/data",readonly:false},
  ]);
  for(const bad of ["C:\\:/work","C:relative:/app","C:/../secret:/app","C:/work:/data:bad","\\\\host\\share:/app"]){
    form.set("binds",bad);
    assert.throws(()=>readExtras(form));
  }
});

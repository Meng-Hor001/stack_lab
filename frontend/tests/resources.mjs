import assert from "node:assert/strict";
import test from "node:test";
import { volumeBackupBlock, entries, compareResources, matchesResource, resourceRows } from "../src/domain/resources.ts";

globalThis.window = { location: { search: "?demo=1" } };
const demo = await import("../src/inventory.ts");

test("demo joins follow container changes and keep stopped attachments", async () => {
  const data = await demo.resourceInventory();
  const volumes = entries(data, "Volumes");
  assert.equal(volumes[1].services[0].state, "exited");
  assert.match(volumes.find(row => row.services[0]?.info.includes("Read-only")).services[0].info, /Read-only/);
  const id = await demo.create({name:"second",image:"postgres:16",host:null,target:null});
  const next = await demo.resourceInventory();
  assert.equal(entries(next, "Images")[1].services.length, 2);
  assert.equal(entries(next, "Volumes")[0].services.length, 1);
  assert.equal(entries(next, "Networks")[1].services[0].id, id);
});

test("image tags handle registry ports, multiple tags and untagged images", async () => {
  const data = await demo.resourceInventory();
  data.images[0].tags = ["host:5000/team/api:v1", "api:latest"];
  data.images[1].tags = null;
  const rows = entries(data, "Images");
  assert.deepEqual(rows[0].cells.slice(0,2), ["host:5000/team/api", "v1"]);
  assert.equal(rows[1].services[0].name, rows[0].services[0].name);
  assert.equal(rows[2].title, "Untagged image");
});

test("incomplete scans preserve unknown usage", async () => {
  const data = {...await demo.resourceInventory(),references:null};
  for (const page of ["Volumes","Networks"]) {
    assert.equal(entries(data,page)[0].cells[3], "Unknown");
  }
});

test("desktop uses resource_inventory and propagates failures without demo fallback", async t => {
  const previous = globalThis.window;
  t.after(() => { globalThis.window = previous; });
  globalThis.window = {location:{search:""},sessionStorage:{getItem:()=>null}};
  const calls = [];
  const snapshot = {server:"pinned",images:[],networks:[],volumes:[],references:null};
  window.__TAURI__ = {core:{invoke:async cmd => {
    calls.push(cmd);
    if (calls.length > 1) throw Error("Docker unavailable");
    return snapshot;
  }}};
  const live = await import("../src/inventory.ts?live");
  assert.throws(() => live.resetDemo(), /demo workspace/);
  assert.deepEqual(await live.resourceInventory(), snapshot);
  await assert.rejects(live.resourceInventory(), /Docker unavailable/);
  assert.deepEqual(calls, ["resource_inventory","resource_inventory"]);
});

test("resource search includes subnet, mount path, service and runtime", async () => {
  const groups = [{runtime: "StackLab Engine", data: await demo.resourceInventory()}];
  const [network] = resourceRows(groups, "Networks");
  assert.equal(network.subnet, "172.22.0.0/16");
  for (const term of [network.subnet, "172.22.0.1", " ORDERS-db ", "stacklab engine"]) {
    assert.ok(matchesResource(network, term));
  }
  assert.ok(matchesResource(resourceRows(groups, "Volumes")[0], "/var/lib/postgresql/data"));
});

test("usage filters include stopped containers and separate incomplete scans", async () => {
  const data = await demo.resourceInventory();
  const groups = [{runtime: "Local", data}];
  const volumes = resourceRows(groups, "Volumes");
  const [db, cache] = volumes, bind = volumes.at(-1);
  assert.equal(cache.usage, "linked");
  assert.ok(compareResources(db, cache, "bytes", -1) < 0);
  for (const direction of [-1, 1]) assert.ok(compareResources(bind, db, "bytes", direction) > 0);
  assert.equal(resourceRows(groups, "Networks").at(-1).usage, "free");
  for (const page of ["Images", "Networks", "Volumes"]) {
    const [row] = resourceRows(groups, page);
    const [missing] = resourceRows([{runtime: "Local", data: {...data, server: "other", references: null}}], page);
    assert.equal(missing.usage, "unknown");
    assert.notEqual(row.key, missing.key);
    assert.ok(compareResources(missing, row, "links", -1) > 0);
  }
});

test("resource controls protect bound paths, built-in networks and offline references", async () => {
  const {deletionBlock} = await import("../src/domain/resources.ts");
  const data = await demo.resourceInventory();
  const groups = [{runtime:"Local", data}];
  assert.match(deletionBlock(resourceRows(groups,"Networks")[1]), /protected/);
  assert.match(deletionBlock(resourceRows(groups,"Volumes").at(-1)), /Bind mounts/);
  const volume = {name:"scratch",scope:"local",driver:"local",created:"2026-12-17T12:01:02Z"};
  const free = { ...data, volumes:[volume],references:[] };
  const [row] = resourceRows([{runtime:"Local",data:free}], "Volumes");
  assert.equal(deletionBlock(row), "");
  assert.deepEqual(row.target, {kind:"delete_volume",name:"scratch",created:volume.created});
  assert.match(deletionBlock({...row,usage:"unknown"}), /verify/);
  assert.match(deletionBlock({...row,usage:"linked"}), /Stopped/);
});

test("desktop sends the resource action to the selected runtime and server exactly once", async () => {
  const {desktopClient} = await import("../src/ipc/client.ts");
  const calls = [];
  const client = desktopClient({invoke:async (...args) => calls.push(args)},"rootless",false);
  const action = {kind:"create_network",name:"my-net"};
  await client.resourceAction("daemon",action);
  assert.deepEqual(calls,[["resource_action",{engine:"rootless",server:"daemon",action}]]);
});

test("bridge attachment candidates exclude members and stopped containers",async()=>{
  const {entries}=await import("../src/domain/resources.ts");
  const bridge={name:"qa",id:"network",scope:"local",driver:"bridge",builtin:false};
  const ref=(id,state,networks={})=>({id,name:id,state,networks});
  const data={networks:[bridge],references:[ref("one","running",{qa:{network_id:"network"}}),
    ref("two","running"),ref("three","exited")]};
  const row=entries(data,"Networks")[0];
  assert.deepEqual(row.candidates,[{name:"two",id:"two"}]);
  assert.equal(row.services[0].id,"one");
  assert.equal(entries({...data,references:null},"Networks")[0].candidates,undefined);
  for (const changes of [{builtin:true},{scope:"swarm"},{driver:"host"}])
    assert.equal(entries({...data,networks:[{...bridge,...changes}]},"Networks")[0].candidates,undefined);
});

test("volume backup requires an identified local volume and known stopped attachments",()=>{
  const row={title:"orders",target:{kind:"delete_volume",created:"today"},details:[],services:[],usage:"free"};
  assert.equal(volumeBackupBlock(row),undefined);
  for(const change of [{usage:"unknown"},{driverOptions:true},{target:undefined},{details:[["Anonymous","Yes"]]},
    {protection:"remote"},...["running","paused","restarting"].map(state=>({services:[{state}]}))])
    assert.ok(volumeBackupBlock({...row,...change}));
});

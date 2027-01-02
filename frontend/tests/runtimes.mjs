import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { acknowledgeEvents, collect, mainRuntime, rowKey } from "../src/domain/runtimes.ts";
import { engines, engineSession } from "../src/state/engine.ts";
import { desktopClient } from "../src/ipc/client.ts";

const id = "a".repeat(64);
function snapshot(socket, server = "daemon") {
  return { server, connection: {socket, version:"1"}, images:["example:1"],
    rows: [{ id, name:"web", state:"running", ports:[], networks:[], image:"example:1" }] };
}

test("Private Docker and a shared Docker socket produce one row, other sockets stay distinct", async () => {
  const fleet = await collect(["stacklab","local","native","rootless"], engines, [], async profile => {
    if (profile === "rootless") throw Error("not installed");
    return snapshot(profile === "native" ? "/run/stacklab.sock" : "/run/shared/docker.sock");
  });
  assert.deepEqual(fleet.sources.map(s => s.engine), ["stacklab","native"]);
  assert.equal(fleet.rows.length, 2);
  assert.equal(fleet.rows[0].runtime.label, "Private Docker");
  assert.notEqual(rowKey(fleet.rows[0]), rowKey(fleet.rows[1]));
  assert.deepEqual(fleet.failures, ["Rootless Docker"]);
  const changed = await collect(["stacklab"], engines, [], async () => snapshot("/run/shared/docker.sock","new"));
  assert.notEqual(rowKey(fleet.rows[0]), rowKey(changed.rows[0]));
  await assert.rejects(collect(["local"], engines, [], async () => { throw Error("down"); }), /Local Docker · down/);
});

test("new resources go to StackLab Engine, or to the first running engine when it is stopped", () => {
  const native = {engine:"native"}, local = {engine:"local"}, remote = {engine:"remote"};
  assert.equal(mainRuntime([native,local,remote],"native"), native);
  assert.equal(mainRuntime([local,remote],"native"), local);
  assert.equal(mainRuntime([native,local],"local"), local);
  assert.equal(mainRuntime([],"native"), undefined);
});

test("new things go to the Docker that is already there", async () => {
  const open = async (agent, saved) => {
    const store = new Map(Object.entries(saved));
    globalThis.window = { location:{search:"",reload(){}}, navigator:{userAgent:agent}, __TAURI__:{core:{}},
      localStorage:{getItem:k=>store.get(k)??null, setItem:(k,v)=>store.set(k,v), removeItem:k=>store.delete(k)} };
    return { api: await import("../src/inventory.ts?home=" + Math.random()), store };
  };
  const native = {engine:"native"}, local = {engine:"local"};
  for (const agent of ["Windows NT","Macintosh","Linux"]) {
    const { api, store } = await open(agent, {"stacklab.engine":"native"});
    assert.equal(api.homeRuntime([native,local]), local);
    assert.equal(api.homeRuntime([native]), native);
    // A choice in Settings wins, and Disconnect forgets it.
    api.pickEngine("native");
    const picked = await open(agent, Object.fromEntries(store));
    assert.equal(picked.api.homeRuntime([native,local]), native);
    picked.api.disconnect();
    assert.equal(picked.store.size, 0);
  }
  // Docker Desktop on Linux has its own socket. Podman is not a Docker.
  const { api } = await open("Linux", {"stacklab.engine":"native"});
  const desktop = {engine:"desktop"};
  assert.equal(api.homeRuntime([native,desktop]), desktop);
  assert.equal(api.homeRuntime([native,{engine:"podman"}]), native);
});

test("an engine nobody chose keeps its reason instead of disappearing", async () => {
  const fleet = await collect(["native","local"], engines, ["local"], async engine => {
    if (engine === "local") throw Error("Docker is not running.");
    return snapshot("/run/native");
  });
  assert.deepEqual(fleet.failures, []);
  assert.deepEqual(fleet.hidden, [{engine:"local", reason:"Docker is not running."}]);
});

test("same ID on two runtimes routes commands to the owning profile with an unmodified ID", async () => {
  const calls = [];
  globalThis.window = { location:{search:""}, navigator:{userAgent:"Linux"}, localStorage:{getItem:k=>k==="stacklab.multiRuntime"?"enabled":null}, __TAURI__:{core:{
    invoke: async (cmd,args) => {
      if (cmd === "list_containers") {
        if (!["local","native"].includes(args.engine)) throw Error("missing");
        return snapshot("/run/"+args.engine, args.engine);
      }
      calls.push([cmd,args.engine,args.id]);
    }
  }}};
  const api = await import("../src/inventory.ts?fleet");
  const fleet = await api.allContainers();
  for (const row of fleet.rows) {
    const client = api.runtimeClient(row.runtime.engine);
    await client.change(row,"stop");
    await client.recentLogs(row.id);
    await client.containerTool(row.id,row.runtime.server,"list","/");
    await client.health(row.id,"http://127.0.0.1:80/health");
    await client.containerStats(row.id);
    await client.create({name:"new",image:"example:1"});
  }
  assert.deepEqual(calls, ["native","local"].flatMap(engine =>
    ["change_container","recent_logs","container_tool","health","container_stats","create_container"].map(cmd =>
      [cmd,engine,cmd === "create_container" ? undefined : id])));
});

test("Docker Desktop reviews setup once and checks for updates", async () => {
  let saved;
  const win = { navigator:{userAgent:"Windows"}, location:{reload(){}},
    localStorage:{getItem:()=>saved, setItem:(_, value)=> {saved=value;}} };
  const session = engineSession(win,true);
  assert.equal(session.firstLaunch,true);
  session.selectEngine("local");
  assert.equal(engineSession(win,true).firstLaunch,false);
  const calls = [];
  const client = desktopClient({invoke:async (...args)=>{calls.push(args);return null;}},"local");
  await client.checkUpdate();
  assert.deepEqual(calls,[["check_update"]]);
});

test("desktop, engine, web, Arch and release notes use the same version", () => {
  const read = path => readFileSync(new URL("../../"+path,import.meta.url),"utf8");
  const version = read("backend/src-tauri/Cargo.toml").match(/^version = "([^"]+)"/m)[1];
  assert.equal(JSON.parse(read("frontend/package.json")).version, version);
  assert.equal(JSON.parse(read("package.json")).version, version);
  assert.equal(read("backend/engine/Cargo.toml").match(/^version = "([^"]+)"/m)[1], version);
  assert.ok(read("packaging/arch/PKGBUILD").split(/\r?\n/).includes("pkgver="+version));
  const notes = read("docs/releases/v"+version+".md");
  assert.ok(notes.length > 100 && notes.includes("StackLab "+version));
  assert.ok(read("CHANGELOG.md").split(/\r?\n/).find(line=>line.startsWith("## ")).split(" ")[1] === version);
  assert.ok(read("README.md").includes("StackLab_"+version+"_amd64.deb"));
  assert.ok(read("README.md").includes("stacklab-"+version+"-1-x86_64.pkg.tar.zst"));
});

test("retired runtime preferences trigger setup without a silent connection", () => {
  const win = { navigator:{userAgent:"Linux"}, localStorage:{getItem:()=>"kiri"} };
  assert.equal(engineSession(win,true).firstLaunch,true);
  assert.equal(Object.hasOwn(engines,"kiri"),false);
});

test("empty runtimes keep network names and unknown scans separate", async () => {
  const result = await collect(["native","local"], engines, [], async engine => ({
    ...snapshot("/run/" + engine), rows: [],
    network_names: engine === "native" ? ["dev-net"] : null,
  }));
  assert.deepEqual(result.sources.map(source => source.network_names), [["dev-net"],null]);
  assert.deepEqual(result.rows, []);
});

test("names are runtime-local and loopback TCP ports are shared across runtimes", async () => {
  const { checkConflicts } = await import("../src/domain/containers.ts");
  const { rows, sources } = await collect(["native", "local"], engines, [],
    async profile => snapshot("/run/" + profile));
  rows[1].name = "other";
  rows[0].ports = [{ ip: "0.0.0.0", host: "8080", target: "80/tcp" }];
  assert.equal(checkConflicts(rows, "web", "", sources[1]), "");
  assert.match(checkConflicts(rows, "web", "", sources[0]), /name/);
  assert.match(checkConflicts(rows, "web", "8080", sources[1]), /8080/);
  rows[0].ports[0].ip = "192.0.2.1";
  assert.equal(checkConflicts(rows, "web", "8080", sources[1]), "");
});

test("Linux reads every local runtime and reports only StackLab Engine when all are down",async()=>{
  const calls=[];
  globalThis.window={location:{search:""},localStorage:{getItem:k=>k==="stacklab.engine"?"rootless":null},
    __TAURI__:{core:{invoke:async (_,args)=>{calls.push(args.engine);throw Error("offline");}}}};
  const api=await import("../src/inventory.ts?pinned");
  await assert.rejects(api.allContainers(),error => error.message === "StackLab Engine · offline");
  assert.deepEqual(calls.sort(),["desktop","local","native","podman","rootless","stacklab"]);
});

test("Windows and macOS list Docker Desktop and StackLab Engine together",async()=>{
  for (const [userAgent,chosen,up,failures] of [["Windows NT 10.0","native",["native","local"],[]],["Macintosh","native",["native","local"],[]],
    ["Windows NT 10.0","native",["local"],["StackLab Engine"]],["Macintosh","local",["local"],[]],["Windows NT 10.0","local",["native"],["Local Docker"]]]) {
    const calls=[];
    globalThis.window={location:{search:""},navigator:{userAgent},localStorage:{getItem:k=>k==="stacklab.engine"?chosen:null},
      __TAURI__:{core:{invoke:async (_,{engine})=>{calls.push(engine);if(!up.includes(engine))throw Error("offline");return snapshot("/run/"+engine,engine);}}}};
    const api=await import("../src/inventory.ts?together="+encodeURIComponent(userAgent+chosen+up));
    const fleet=await api.allContainers();
    assert.deepEqual(calls.sort(),["local","native"]);
    assert.deepEqual(fleet.sources.map(s=>s.engine),up);
    assert.deepEqual(fleet.failures,failures);
  }
});

test("interrupted and partial inventory reads preserve unprocessed Docker events", async () => {
  const cursors = new Map([["local/a",1],["native/b",2]]);
  const events = await Promise.allSettled([{key:"local/a",cursor:3},{key:"native/b",cursor:4}]);
  acknowledgeEvents(cursors,events,undefined);
  assert.deepEqual([...cursors.values()],[1,2]);
  acknowledgeEvents(cursors,events,{sources:[{engine:"local",server:"a"}],failures:["native"]});
  assert.deepEqual([...cursors.values()],[3,2]);
  acknowledgeEvents(cursors,events,null);
  assert.deepEqual([...cursors.values()],[3,4]);
});

test("runtimes that are not running are skipped without a message", async () => {
  const read = async engine => {
    if (engine !== "native") throw Error("socket missing");
    return {server:"native",images:[],rows:[]};
  };
  const fleet = await collect(["native","local","podman","remote"], engines, ["local","podman"], read);
  assert.deepEqual(fleet.sources.map(s => s.engine), ["native"]);
  assert.deepEqual(fleet.failures, [engines.remote]);
  await assert.rejects(collect(["local"], engines, ["local"], read), /No engine is available/);
});

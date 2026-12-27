import assert from "node:assert/strict";
import test from "node:test";

test("browser is disconnected by default and never supplies fixtures", async () => {
  globalThis.window = { location: { search: "" } };
  const api = await import("../src/inventory.ts?browser");
  assert.equal(api.demo, false);
  await assert.rejects(api.inventory(), /desktop/);
  await assert.rejects(api.resourceInventory(), /desktop/);
  await assert.rejects(api.create({}), /desktop/);
  assert.throws(api.resetDemo, /demo workspace/);
});

test("each runtime client requests its own engine and preserves empty results", async () => {
  for (const engine of ["local", "desktop", "rootless", "stacklab", "native", "podman"]) {
    const calls = [];
    let selected = engine;
    let reloads = 0;
    globalThis.window = {
      sessionStorage: { getItem: () => selected, setItem: (_, id) => { selected = id; } },
      location: { search: "?demo=1", reload: () => reloads++ },
      __TAURI__: {core: {invoke: async (command, args) => {
        calls.push([command,args]);
        if (command === "list_containers") return {server:engine,rows:[],images:[]};
        if (command === "resource_inventory") throw Error("Socket unavailable");
      }}},
    };
    const api = await import("../src/inventory.ts?desktop=" + engine);
    assert.equal(api.demo, false);
    assert.equal(api.engine, "native", "Linux always uses StackLab Engine");
    const client = api.runtimeClient(engine);
    assert.deepEqual((await client.inventory()).rows, []);
    await assert.rejects(client.resourceInventory(), /Socket unavailable/);
    await client.create({name:"example"});
    await client.change({id:"id", name:"example"}, "stop");
    await client.recentLogs("id");
    await client.health("id", "http://127.0.0.1:8080/health");
    await client.containerStats("id");
    assert.deepEqual(calls.slice(-3).map(([name]) => name), ["recent_logs","health","container_stats"]);
    assert.equal(calls.length, 7);
    assert(calls.every(([,args]) => args.engine === engine));
    if (engine === "stacklab" || engine === "native") {
      await client.manageStacklab(true);
      assert.deepEqual(calls.at(-1), ["manage_stacklab",{engine,start:true}]);
    } else await assert.rejects(client.manageStacklab(false), /Select StackLab/);
    api.selectEngine("local");
    assert.equal(selected,"local");
    assert.equal(reloads,1);
  }
});

test("new desktop sessions select StackLab Engine and never fall back on failure", async () => {
  for (const saved of [null, "unknown", "__proto__"]) {
    const requests = [];
    globalThis.window = {
      sessionStorage: { getItem: () => saved },
      __TAURI__: { core: { invoke: async (command, args) => {
        requests.push([command, args]);
        throw Error("StackLab socket missing");
      } } },
    };
    const api = await import("../src/inventory.ts?default=" + saved);
    assert.equal(api.engineLabel, "StackLab Engine");
    assert.equal(api.demo, false);
    await assert.rejects(api.inventory(), /socket missing/);
    assert.deepEqual(requests, [["list_containers", { engine: "native" }]]);
  }
});

test("Engine Center probes the requested socket without switching or starting it", async () => {
  const calls = [];
  globalThis.window = {
    sessionStorage: {getItem: () => "native"},
    __TAURI__: {core:{invoke: async (name, args) => {
      calls.push([name, args]);
      return {socket:"unix:///var/run/docker.sock", checks:[], server:"local", error:null};
    }}},
  };
  const api = await import("../src/inventory.ts?engine-center");
  const report = await api.inspectEngine("local");
  assert.equal(api.engine, "native");
  assert.equal(api.engineState(report).status, "Connected");
  await assert.rejects(api.manageStacklab(false,"rootless"));
  await assert.rejects(api.manageStacklab(true,"local"));
  assert.deepEqual(calls, [["engine_report",{engine:"local"}]]);
  await api.manageStacklab(true,"stacklab");
  assert.deepEqual(calls.at(-1), ["manage_stacklab",{engine:"stacklab", start:true}]);
});

test("Engine Center distinguishes missing prerequisites, stopped and unhealthy services", async () => {
  globalThis.window = {};
  const {engineState, inspectEngine} = await import("../src/inventory.ts?diagnostic-states");
  const unavailable = { checks:[], active:null, error:"Socket missing", server:null };
  assert.equal(engineState(unavailable).status,"Unavailable");
  assert.equal(engineState({...unavailable,active:false}).status,"Stopped");
  assert.equal(engineState({...unavailable,active:true}).status,"API unavailable");
  const blocked = {...unavailable,checks:[{name:"podman",ok:false},{name:"curl",ok:true}]};
  assert.equal(engineState(blocked).status,"Setup required");
  assert.equal(engineState(blocked).missing.length,1);
  await assert.rejects(inspectEngine("native"),/desktop app/);
});

test("Windows and macOS desktop use local Docker when a Linux-only engine was saved", async () => {
  for (const userAgent of ["Windows NT 10.0", "Macintosh"]) {
    globalThis.window = {
      __TAURI__: { core: {} },
      navigator: { userAgent },
      sessionStorage: { getItem: key => key === "stacklab.engine" ? "podman" : null },
    };
    const api = await import("../src/inventory.ts?platform=" + encodeURIComponent(userAgent));
    assert.equal(api.engine, "local");
    assert.equal(api.demo, false);
  }
});

test("macOS offers Remote Docker and Windows does not", async () => {
  for (const [userAgent, engine, profiles] of [["Macintosh", "remote", ["native", "local", "remote"]], ["Windows NT 10.0", "local", ["native", "local"]]]) {
    globalThis.window = { __TAURI__: { core: {} }, navigator: { userAgent }, sessionStorage: { getItem: () => null },
      localStorage: { getItem: key => key === "stacklab.engine" ? "remote" : null } };
    const api = await import("../src/inventory.ts?remote=" + encodeURIComponent(userAgent));
    assert.equal(api.engine, engine);
    assert.deepEqual(api.profiles, profiles);
    assert.equal(api.firstLaunch, engine === "local");
  }
});

test("Linux desktop asks once, then always uses StackLab Engine with every local runtime", async () => {
  let saved = null;
  globalThis.window = {
    __TAURI__: { core: {} },
    localStorage: { getItem: () => saved, setItem: (_, value) => { saved = value; } },
    location: { reload() {} },
  };
  const initial = await import("../src/inventory.ts?first");
  assert.equal(initial.firstLaunch, true);
  assert.deepEqual(initial.profiles, ["native"]);
  initial.selectEngine("local");
  const next = await import("../src/inventory.ts?next");
  assert.equal(next.firstLaunch, false, "an engine saved by an older version still counts as set up");
  assert.equal(next.engine, "native");
  assert.equal(next.multiRuntime, true);
});

test("setup is opt-in, sends no package names, and opens Engine Center once", async () => {
  const calls = [];
  const data = new Map();
  globalThis.window = {
    __TAURI__: { core: { invoke: async (...args) => calls.push(args) } },
    sessionStorage: {setItem: (k,v) => data.set(k,v), getItem: k => data.get(k)},
    location: { reload() {} },
  };
  const api = await import("../src/inventory.ts?setup");
  api.selectEngine("native", true);
  assert.equal(data.get("stacklab.setup"), "native");
  assert.deepEqual(calls, []);
  await api.installRuntime();
  assert.deepEqual(calls, [["install_runtime"]]);
});

test("only the desktop app can set up StackLab Engine", async () => {
  globalThis.window = {navigator: {userAgent: ""}};
  await assert.rejects((await import("../src/inventory.ts?blocked")).installRuntime(), /desktop app/);
});

test("Windows and macOS keep a saved StackLab Engine and can set it up", async () => {
  for (const [userAgent, platform] of [["Windows NT 10.0", "windows"], ["Macintosh", "macos"]]) {
    const calls = [];
    globalThis.window = { navigator: { userAgent }, __TAURI__: { core: { invoke: async name => { calls.push(name); } } },
      localStorage: { getItem: key => key === "stacklab.engine" ? "native" : null } };
    const api = await import("../src/inventory.ts?managed=" + platform);
    assert.equal(api.engine, "native");
    assert.equal(api.platform, platform);
    await api.installRuntime();
    await api.manageStacklab(true, "native");
    assert.deepEqual(calls, ["install_runtime", "manage_stacklab"]);
  }
});

test("explicit installed demo isolates storage, API and engine commands", async () => {
  const calls = [];
  globalThis.window = {
    sessionStorage:{getItem:key=>key==="stacklab.simulated"?"yes":null},
    location:{search:""},
    __TAURI__:{core:{invoke:async name=>calls.push(name)}},
  };
  const api = await import("../src/inventory.ts?installed-demo");
  assert.ok(api.installed && api.demo && !api.desktop && !api.firstLaunch);
  assert.ok((await api.inventory()).rows.length);
  await assert.rejects(api.sendRequest({}));
  await assert.rejects(api.requestHistory("dev",{kind:"list"}));
  await assert.rejects(api.runtimeClient("native").inventory());
  assert.deepEqual(calls,[]);
});

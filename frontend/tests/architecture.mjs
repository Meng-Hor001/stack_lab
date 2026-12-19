import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { desktopClient } from "../src/ipc/client.ts";
import { commandError } from "../src/ipc/errors.ts";
import { demoInventory } from "../src/demo/containers.ts";
import { demoRequest } from "../src/demo/requests.ts";

test("only the typed client talks to Tauri and domain modules stay independent", () => {
  const root = fileURLToPath(new URL("../src/", import.meta.url));
  for (const name of readdirSync(root, { recursive: true })) {
    if (!/\.tsx?$/.test(name)) continue;
    const path = name.replaceAll("\\", "/");
    const text = readFileSync(join(root, name), "utf8");
    if (path !== "ipc/client.ts") assert.doesNotMatch(text, /__TAURI__|\.invoke[<(]/, path);
    if (path.startsWith("domain/")) assert.doesNotMatch(text, /\bwindow\.|from ["'](?:react|\.\.\/)/, path);
    if (path.startsWith("demo/")) assert.doesNotMatch(text, /from ["']\.\.\/(?:inventory|ipc)/, path);
  }
});

test("versioned failures preserve cancellation and unknown outcome without replay", async () => {
  for (const code of ["cancelled", "container_gone", "outcome_unknown", "busy", "interrupted", "storage", "failure"]) {
    let attempts = 0;
    const client = desktopClient({ invoke: async () => {
      attempts++;
      throw { version: 1, code, message: "Translated message" };
    } }, "local", false);
    await assert.rejects(client.change({ id: "id", name: "web" }, "restart"),
      error => error.code === code && error.message === "Translated message");
    assert.equal(attempts, 1);
  }
  assert.equal(commandError({ code: "cancelled", message: "unexpected" }).code, "failure");
  assert.equal(commandError("outcome uncertain").code, "failure");
});

test("workspace storage has no implicit Docker target", async () => {
  const calls = [];
  const client = desktopClient({ invoke: async (...args) => calls.push(args) }, "native", false);
  await client.workspace({ kind: "list" });
  assert.deepEqual(calls, [["workspace", { action: { kind: "list" } }]]);
});

test("each demo owns its fixtures and only simulates matching ports", async () => {
  const a = demoInventory(), b = demoInventory();
  const [row] = (await a.inventory()).rows;
  assert.equal(demoRequest(row, "GET", "http://127.0.0.1:18080/health").status, "200 OK");
  assert.equal(demoRequest(row, "GET", "http://127.0.0.1:8080/health"), null);
  await a.change(row, "stop");
  assert.equal((await a.inventory()).rows[0].state, "exited");
  assert.equal((await b.inventory()).rows[0].state, "running");
  await assert.rejects(a.create({ name: "unknown", image: "missing:local" }));
  assert.equal((await a.resourceInventory()).references.length, 6);
});

test("window controls target the main desktop window", async () => {
  const calls = [];
  const client = desktopClient({invoke: async (cmd,args) => calls.push([cmd,args])},"native",false);
  for (const action of ["minimize","toggle_maximize","close","start_dragging"]) await client.windowAction(action);
  await client.resizeWindow("SouthEast");
  assert.equal(calls.at(-1)[1].value,"SouthEast");
  assert.deepEqual(calls.map(([cmd])=>cmd),["minimize","toggle_maximize","close","start_dragging","start_resize_dragging"].map(name=>"plugin:window|"+name));
  assert.ok(calls.every(([,args])=>args.label==="main"));
});

test("Compose sends only a pinned runtime and action, file selection stays native", async () => {
  const calls = [];
  const client = desktopClient({invoke:async (...args)=>calls.push(args)},"rootless",false);
  await client.composeProject("server","generation",false);
  assert.deepEqual(calls,[["compose_project",{engine:"rootless",server:"server",generation:"generation",up:false}]]);
});

test("demo cannot enable Caddy, run workflows or start Compose",async()=>{
  const calls=[];
  globalThis.window={location:{search:""},sessionStorage:{getItem:key=>key==="stacklab.simulated"?"yes":null},
    __TAURI__:{core:{invoke:async (...args)=>calls.push(args)}}};
  const api=await import("../src/inventory.ts?simulatedTools");
  await assert.rejects(api.localHttps("start"),/desktop/);
  await assert.rejects(api.runtimeClient("local").runWorkflow("id","generation","{}"),/desktop/);
  await assert.rejects(api.runtimeClient("local").composeProject("server","generation",true),/desktop/);
  assert.deepEqual(calls,[]);
});

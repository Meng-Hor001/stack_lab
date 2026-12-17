import assert from "node:assert/strict";
import test from "node:test";
import { entries } from "../src/domain/resources.ts";

globalThis.window = { location: { search: "?demo=1" } };
const demo = await import("../src/inventory.ts");

test("demo joins follow container changes and keep stopped attachments", async () => {
  const data = await demo.resourceInventory();
  const volumes = entries(data, "Volumes");
  assert.equal(volumes[1].services[0].state, "exited");
  assert.match(volumes[2].services[0].info, /Read-only/);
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

test("desktop uses resource_inventory and propagates failures without demo fallback", async () => {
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

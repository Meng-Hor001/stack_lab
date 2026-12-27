import test from "node:test";
import assert from "node:assert/strict";
import { cleanupPlan, cleanupSections, suggested, sum, withVolumeSizes } from "../src/domain/cleanup.ts";
import { logBars, loggedRequest, logMatcher, logTime, logTone, mergeLogs, requestId } from "../src/domain/logStream.ts";
import { findCommands } from "../src/domain/palette.ts";
import { demoInventory } from "../src/demo/containers.ts";

const source = { engine: "local", server: "Local Docker", label: "Local Docker" };
async function setup(change = data => data) {
  const store = demoInventory();
  const data = change(await store.resourceInventory());
  const { rows } = await store.inventory();
  const groups = [{ runtime: source.label, data: { ...data, server: source.server } }];
  return { store, groups, rows, usage: [await store.diskUsage()] };
}

test("cleanup offers only unused items and never selects volumes or containers", async () => {
  const { groups, rows, usage } = await setup();
  const sections = cleanupSections(groups, rows, [source], usage);
  const [images, containers, volumes, networks] = sections;
  assert.deepEqual(images.items.map(item => item.title).sort(), ["Untagged image", "orders-worker:old", "python:3.11"].sort());
  assert.ok(containers.items.length && containers.items.every(item => !["running", "paused"].includes(item.container.state)));
  assert.deepEqual(volumes.items.map(item => item.title), ["old-orders-data"]);
  assert.deepEqual(networks.items.map(item => item.title), ["old-orders"]);
  assert.deepEqual([...suggested(sections)].sort(), images.items.map(item => item.key).sort());
});

test("cleanup hides everything whose use could not be confirmed", async () => {
  const { groups, rows, usage } = await setup(data => ({ ...data, references: null }));
  const [images, , volumes, networks] = cleanupSections(groups, rows, [source], usage);
  assert.deepEqual([images, volumes, networks].map(section => section.items.length), [0, 0, 0]);
});

test("cleanup never matches an item to a different server", async () => {
  const { groups, rows, usage } = await setup();
  for (const section of cleanupSections(groups, rows, [{ ...source, server: "replaced" }], usage))
    if (section.kind !== "containers") assert.equal(section.items.length, 0);
});

test("cleanup deletes containers before the volumes they hold", async () => {
  const { groups, rows, usage } = await setup();
  const items = cleanupSections(groups, rows, [source], usage).flatMap(section => section.items);
  const [[owner, batch], ...others] = cleanupPlan(items);
  assert.equal(owner, source);
  assert.equal(others.length, 0);
  assert.ok(batch.containers.length);
  assert.equal(batch.containers.length + batch.targets.length, items.length);
});

test("unknown sizes stay unknown", async () => {
  assert.equal(sum([null, undefined]), null);
  assert.equal(sum([]), 0);
  assert.equal(sum([null, 5]), 5);
  const { groups, usage } = await setup();
  const [sized] = withVolumeSizes(groups, [{ ...usage[0], volumes: { "worker-cache": 7 } }]);
  assert.equal(sized.data.volumes.find(volume => volume.name === "worker-cache").usage_bytes, 7);
  assert.equal(withVolumeSizes(groups, [])[0], groups[0]);
});

test("logs from several containers merge in time order across zones and precisions", () => {
  const merged = mergeLogs([
    { key: "a", name: "api", lines: ["2026-12-25T10:00:00.000002Z second", "  at stack line", "2026-12-25T10:00:03Z last"] },
    { key: "b", name: "db", lines: ["2026-12-25T12:00:00.000001+02:00 first", "2026-12-25T10:00:01Z third"] },
  ]);
  assert.deepEqual(merged.map(entry => entry.name), ["db", "api", "api", "db", "api"]);
  assert.match(merged[2].line, /stack line/);
  assert.ok(Number.isNaN(logTime("no time here")));
});

test("repeated log lines keep separate and stable ids", () => {
  const lines = ["2026-12-25T10:00:00Z same", "2026-12-25T10:00:00Z same"];
  const read = () => mergeLogs([{ key: "a", name: "api", lines }]).map(entry => entry.id);
  assert.equal(new Set(read()).size, 2);
  assert.deepEqual(read(), read());
});

test("log search takes text or a pattern and rejects an unfinished pattern", () => {
  const [entry] = mergeLogs([{ key: "a", name: "orders-api", lines: ["10:43:02.509   GET /orders/99 status=404 12 ms x-request-id=7f3a1c02-5b1e"] }]);
  assert.ok(logMatcher("ORDERS/99", false)(entry));
  assert.ok(logMatcher("orders-api", false)(entry));
  assert.ok(!logMatcher("4\\d\\d", false)(entry));
  assert.ok(logMatcher("status=4\\d\\d", true)(entry));
  assert.equal(logMatcher("(", true), undefined);
  assert.equal(logTone(entry), "warn");
  assert.equal(requestId(entry.message), "7f3a1c02-5b1e");
  assert.deepEqual(loggedRequest(entry.message), { method: "GET", path: "/orders/99" });
  assert.equal(logTone({ severity: "info", message: "took 512 ms for 404 rows" }), undefined);
});

test("the log chart counts every timed line once", () => {
  const lines = Array.from({ length: 40 }, (_, i) => `2026-12-25T10:00:${String(i).padStart(2, "0")}Z ${i % 10 ? "INFO ok" : "ERROR failed"}`);
  const bars = logBars(mergeLogs([{ key: "a", name: "api", lines }]));
  assert.equal(bars.length, 60);
  assert.equal(bars.reduce((n, bar) => n + bar.count, 0), 40);
  assert.equal(bars.reduce((n, bar) => n + bar.error, 0), 4);
  assert.deepEqual(logBars([]), []);
});

test("the command palette needs every word and puts name matches first", () => {
  const command = (group, label, detail = "", terms) => ({ group, label, detail, terms });
  const list = [command("Go to", "postgres", "Image"), command("Actions", "Restart orders-api", "orders:v1"), command("Actions", "Stop worker", "orders:v1"),
    command("Go to", "orders-api", "Container"), command("Go to", "Disk cleanup", "Page", "prune")];
  assert.deepEqual(findCommands(list, "orders").map(item => item.label), ["Restart orders-api", "Stop worker", "orders-api"]);
  assert.deepEqual(findCommands(list, "restart api").map(item => item.label), ["Restart orders-api"]);
  assert.deepEqual(findCommands(list, "prune").map(item => item.label), ["Disk cleanup"]);
  assert.equal(findCommands(list, "missing").length, 0);
  assert.equal(findCommands(list, "", 1).length, 2);
});

test("demo logs exist for more than one container", async () => {
  const { store, rows } = await setup();
  const read = await Promise.all(rows.map(row => store.recentLogs(row.id)));
  assert.ok(read.filter(lines => lines.length).length > 2);
});

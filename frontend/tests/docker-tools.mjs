import test from "node:test";
import assert from "node:assert/strict";
import { cleanupPlan, cleanupSections, suggested, sum, withVolumeSizes } from "../src/domain/cleanup.ts";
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

test("the command palette needs every word and puts name matches first", () => {
  const command = (group, label, detail = "", terms) => ({ group, label, detail, terms });
  const list = [command("Go to", "postgres", "Image"), command("Actions", "Restart orders-api", "orders:v1"), command("Actions", "Stop worker", "orders:v1"),
    command("Go to", "orders-api", "Container"), command("Go to", "Disk cleanup", "Page", "prune")];
  assert.deepEqual(findCommands(list, "orders").map(item => item.label), ["orders-api", "Restart orders-api", "Stop worker"]);
  assert.deepEqual(findCommands(list, "restart api").map(item => item.label), ["Restart orders-api"]);
  const pages = [command("Actions", "Free disk space", "Find unused images and volumes"), command("Go to", "Images", "Page")];
  assert.deepEqual(findCommands(pages, "images").map(item => item.label), ["Images", "Free disk space"]);
  assert.deepEqual(findCommands(pages, "").map(item => item.label), ["Free disk space", "Images"]);
  assert.deepEqual(findCommands(list, "prune").map(item => item.label), ["Disk cleanup"]);
  assert.equal(findCommands(list, "missing").length, 0);
  assert.equal(findCommands(list, "", 1).length, 2);
});

test("demo logs exist for more than one container", async () => {
  const { store, rows } = await setup();
  const read = await Promise.all(rows.map(row => store.recentLogs(row.id)));
  assert.ok(read.filter(lines => lines.length).length > 2);
});

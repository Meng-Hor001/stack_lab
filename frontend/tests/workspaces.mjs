import test from "node:test";
import assert from "node:assert/strict";
import { previewStore } from "../src/demo/workspaces.ts";
import { pinnedIds } from "../src/domain/workspaces.ts";

test("preview keeps references separate by workspace and engine", () => {
  const run = previewStore();
  const first = run({ kind: "list" }).active;
  const { active: id } = run({ kind: "create", name: " QA " });
  const pin = { kind: "pin", id, scope: "engine-a", container: "a", enabled: true };
  run(pin);
  assert.equal(pinnedIds(run(pin), "engine-a").size, 1);
  assert.equal(pinnedIds(run(pin), "engine-b").size, 0);
  assert.deepEqual(run({ kind: "select", id: first }).pins, []);
  assert.throws(() => run(pin));
  assert.equal(run({ kind: "select", id }).pins.length, 1);
  assert.deepEqual(run({ ...pin, enabled: false }).pins, []);
  assert.equal(run({ kind: "delete", id }).active, first);
  assert.equal(previewStore()({ kind: "list" }).items.length, 1);
});

test("empty names, duplicate names and deleting the last workspace are rejected", () => {
  const run = previewStore();
  const id = run({ kind: "list" }).active;
  assert.throws(() => run({ kind: "delete", id }));
  assert.throws(() => run({ kind: "create", name: "  " }));
  run({ kind: "create", name: "Test" });
  assert.throws(() => run({ kind: "rename", id, name: " test " }));
  assert.equal(run({ kind: "rename", id, name: " Build " }).items[0].name, "Build");
});

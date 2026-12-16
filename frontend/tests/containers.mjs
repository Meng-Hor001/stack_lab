import assert from "node:assert/strict";
import test from "node:test";
globalThis.window = {};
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
  assert(confirmed(rows, old.id, "restart"));
});

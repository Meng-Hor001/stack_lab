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

test("health checks use only eligible bindings and never substitute another selected port", async () => {
  const { healthPort, healthUrl } = await import("../src/domain/containers.ts");
  const port = { ip: "127.0.0.1", host: "8080", target: "80/tcp" };
  for (const invalid of [{ip:"::"}, {ip:"10.0.0.1"}, {target:"80/udp"}, {target:"0/tcp"},
    {host:"0"}, {host:"65536"}, {host:"08080"}, {host:"+8080"}]) {
    assert.equal(healthPort({...port, ...invalid}), false);
  }
  const row = {state:"running", ports:[{...port,ip:"::"}, {...port,ip:"0.0.0.0",host:"9090"}, port]};
  assert.equal(healthUrl(row, ""), "http://127.0.0.1:9090/health");
  assert.equal(healthUrl(row, "8080"), "http://127.0.0.1:8080/health");
  assert.equal(healthUrl(row, "7777"), "");
  assert.equal(healthUrl({...row, state:"exited"}, "8080"), "");
  assert.equal(healthUrl(undefined, ""), "");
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
});

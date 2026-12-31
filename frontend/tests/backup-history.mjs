import { passwordProblem, scheduleOf } from "../src/domain/schedules.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { backupHistory, recordBackup, recordVolumeBackup, subscribeBackups, volumeBackupTime } from "../src/state/backupHistory.ts";

test("backup history records newest first, caps session entries and releases subscribers", () => {
  let changes = 0;
  const unsubscribe = subscribeBackups(() => changes++);
  const original = backupHistory();
  for (let i = 0; i < 50; i++) recordBackup("Volume", false, String(i));
  unsubscribe();
  recordBackup("Container", true, "copy");
  const history = backupHistory();
  assert.equal(changes, 50);
  assert.equal(original.length, 0);
  assert.equal(history.length, 50);
  assert.equal(history[0].action, "Restore");
  assert.equal(history[1].action, "Backup");
  assert.equal(history[49].target, "1");
});

test("volume backup dates survive a restart and never pass to a replaced volume", t => {
  const old = globalThis.window, saved = new Map();
  t.after(() => { globalThis.window = old; });
  const volume = { name:"orders", created:"today" };
  assert.equal(volumeBackupTime("engine", volume), undefined);
  globalThis.window = { localStorage:{ getItem:key => saved.get(key) ?? null, setItem:(key, value) => saved.set(key, value) } };
  recordVolumeBackup("engine", volume);
  assert.ok(volumeBackupTime("engine", volume) > 0);
  assert.equal(volumeBackupTime("other", volume), undefined);
  assert.equal(volumeBackupTime("engine", { ...volume, created:"tomorrow" }), undefined);
  const time = volumeBackupTime("engine", volume);
  recordVolumeBackup("engine", volume, 5000);
  assert.equal(volumeBackupTime("engine", volume), time);
  for (const [key] of saved) saved.set(key, "broken");
  assert.equal(volumeBackupTime("engine", volume), undefined);
});

test("a schedule belongs to one exact volume and a new password must be strong and repeated", () => {
  const item = { server:"engine", name:"orders", created:"today" };
  const row = (server, created) => ({ server, target:{ kind:"delete_volume", name:"orders", created } });
  assert.equal(scheduleOf([item], row("engine", "today")), item);
  assert.equal(scheduleOf([item], row("other", "today")), undefined);
  assert.equal(scheduleOf([item], row("engine", "tomorrow")), undefined);
  assert.equal(passwordProblem("", ""), "");
  assert.match(passwordProblem("short", "short"), /12/);
  assert.match(passwordProblem("", "example password"), /12/);
  assert.match(passwordProblem("example password", ""), /match/);
  assert.equal(passwordProblem("example password", "example password"), "");
});

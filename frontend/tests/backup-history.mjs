import test from "node:test";
import assert from "node:assert/strict";
import { backupHistory, recordBackup, subscribeBackups } from "../src/state/backupHistory.ts";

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

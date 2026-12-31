import assert from "node:assert/strict";
import { test } from "node:test";
import { freeName, nameProblem, originalName, userOf } from "../src/domain/restore.ts";

const file = (name, source = null) => ({ id: "1", kind: "volume", file: name, size: 1, locked: !source, source, saved: null });

test("a restore suggests a name that is free", () => {
  assert.equal(originalName(file("backup.slvolume", "orders")), "orders");
  // A locked file only shows its own name. The time that StackLab adds is left out.
  assert.equal(originalName(file("orders-db-1798500000.slvolume")), "orders-db");
  assert.equal(originalName(file("orders.slbackup")), "orders");
  assert.equal(originalName(file("my old data.slvolume")), "restored");
  assert.equal(freeName("orders", ["web"]), "orders");
  assert.equal(freeName("orders", ["orders"]), "orders-restored");
  assert.equal(freeName("orders", ["orders", "orders-restored"]), "orders-restored-2");
  const long = "a".repeat(128);
  assert.equal(nameProblem(freeName(long, [long]), [long]), "");
  assert.match(nameProblem("orders", ["orders"]), /already used/);
  assert.match(nameProblem("--all", []), /at least 2/);
});

test("the next steps name the container that used the old volume", () => {
  const row = (name, mounts) => ({ name, mounts });
  const group = { data: { references: [
    row("web", [{ kind: "bind", name: null, destination: "/orders" }]),
    row("db", [{ kind: "volume", name: "orders", destination: "/var/lib/data" }]),
  ] } };
  assert.deepEqual(userOf("orders", group), { container: "db", path: "/var/lib/data" });
  assert.equal(userOf("other", group), undefined);
  assert.equal(userOf("orders", { data: { references: null } }), undefined);
});

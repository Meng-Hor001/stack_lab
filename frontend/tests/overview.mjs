import test from "node:test";
import assert from "node:assert/strict";
import { activity, capacity, rate } from "../src/domain/overview.ts";

test("missing samples are distinct from zero utilization", () => {
  assert.equal(rate(null), "—");
  assert.equal(rate(0), "0 B/s");
  assert.equal(rate(1200000), "1.2 MB/s");
  assert.equal(capacity([0, 0]).percent, null);
  assert.equal(capacity([0, 100]).percent, 0);
});

test("activity drops credentials, custom paths, query, response and fragment", () => {
  const show = url => activity("dev", "local", "GET", { url, body: "secret", headers: ["secret"] });
  const result = show("https://user:secret@example.org/secret?q=secret#secret");
  assert.equal(result.target, "https://example.org");
  assert.ok(!JSON.stringify(result).includes("secret"));
  assert.equal(show("https://example.org/health?q=secret").target, "https://example.org/health");
  assert.equal(show("invalid").target, "[redacted]");
});

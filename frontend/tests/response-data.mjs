import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewTemplate, resolveRequest, templateOf } from "../src/domain/apiLibrary.ts";
import { capture } from "../src/domain/captures.ts";
import { executeRun, planRun } from "../src/domain/collectionRun.ts";
import { prettyJson } from "../src/domain/json.ts";
import { captureOf, equalTest, isGroup, isPrivate, linePlaces, sortRows, suggestTests, tableOf, typeTest, writeCsv } from "../src/domain/responseData.ts";
import { runTest, testProblem } from "../src/domain/responseTests.ts";

const body = JSON.stringify({ customer: { id: 25, "full/name": "Dara, \"D\"", tags: [], ok: true }, orders: [{ id: 1, token: "abc" }, { id: 2, note: null }], $id: "x", "a.b": [[3]] });
const reply = { url: "http://api.test/", status: 201, ms: 20, headers: [], body, truncated: false, binary: false, bytes: body.length };

test("every line of a response points at its own value", () => {
  const pretty = prettyJson(body), places = linePlaces(pretty);
  assert.equal(places.length, pretty.split("\n").length);
  const known = places.filter(Boolean);
  assert.deepEqual(known.slice(0, 6).map(p => p.path), ["", "customer", "customer.id", "/customer/full~1name", "customer.tags", "customer.ok"]);
  assert.ok(known.some(p => p.path === "orders[1].id") && known.some(p => p.path === "/a.b/0/0") && known.some(p => p.path === "/$id"));
  for (const place of known) {
    assert.ok(runTest(reply, typeTest(place)).passed, "type " + place.path);
    if (!isGroup(place)) assert.ok(runTest(reply, equalTest(place)).passed, "value " + place.path);
  }
  const id = known.find(p => p.path === "customer.id"), order = known.find(p => p.path === "orders[0].id"), token = known.find(p => p.name === "token");
  assert.deepEqual(captureOf(id), ["/customer/id", "customer_id"]);
  assert.equal(captureOf(order)[1], "order_id");
  assert.equal(capture([], reply, [captureOf(order)]).variables[0].value, "1");
  assert.ok(isPrivate(token) && !isPrivate(id));
});

test("suggested tests pass on the response they came from and can be saved", () => {
  for (const text of [body, '[{"id":1,"token":"a"}]', "[]", "7", "plain"]) {
    const from = { ...reply, body: text }, tests = suggestTests(from);
    assert.ok(tests.every(t => !testProblem(t) && runTest(from, t).passed), text);
    assert.doesNotThrow(() => reviewTemplate(templateOf({ method: "GET", url: "http://api.test/", params: [], headers: [], format: "none", body: "", tests })));
  }
});

test("status and time are tests too", async () => {
  const run = (from, op, value) => runTest({ ...reply, binary: true }, { from, path: "", op, value }).passed;
  assert.ok(run("status", "equals", "201") && run("status", "below", "300") && run("time", "below", "21"));
  assert.ok(!run("status", "equals", "200") && !run("time", "below", "20") && !run("status", "equals", "ok"));
  const request = { id: "r", name: "Missing", group: "g", method: "GET", url: "http://api.test/x", params: [], headers: [], format: "none", body: "", tests: [{ from: "status", path: "", op: "equals", value: "404" }] };
  const results = [];
  await executeRun(planRun([{ request, values: {} }], undefined, []), async () => ({ ...reply, status: 404 }), new AbortController().signal, r => results.push(r.result));
  assert.deepEqual(results, ["Passed"]);
  const redirects = value => resolveRequest({ ...request, auth: null, tests: [{ ...request.tests[0], value }] }, undefined).redirects;
  assert.ok(redirects("200") && !redirects("302"));
});

test("a list of objects becomes a table", () => {
  const table = tableOf('{"data":{"items":[{"id":12345678901234567890,"n":"b"},{"id":2,"x":{"y":1},"n":"a,\\"q\\""}]}}');
  assert.deepEqual([table.name, table.columns, table.total], ["data.items", ["id", "n", "x"], 2]);
  assert.deepEqual(table.rows, [["12345678901234567890", "b", ""], ["2", 'a,"q"', '{"y":1}']]);
  assert.equal(writeCsv(table), 'id,n,x\r\n12345678901234567890,b,\r\n2,"a,""q""","{""y"":1}"\r\n');
  assert.equal(writeCsv({ ...table, columns: ["a"], rows: [["=1+1"], ["-5"], ["-a"]] }), "a\r\n'=1+1\r\n-5\r\n'-a\r\n");
  assert.deepEqual(sortRows([["10"], [""], ["9"]], 0, false), [["9"], ["10"], [""]]);
  assert.deepEqual(sortRows([["10"], [""], ["9"]], 0, true), [["10"], ["9"], [""]]);
  for (const text of ["[1,2]", "{}", "[]", '{"a":[{"b":1},2]}', "x"]) assert.equal(tableOf(text), undefined, text);
});

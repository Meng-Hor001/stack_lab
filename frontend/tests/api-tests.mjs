import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyLibrary, exportData, importData, interpolate, destination, templateOf, validate, variableIssues, reviewTemplate } from "../src/domain/apiLibrary.ts";
import { executeRun, planRun } from "../src/domain/collectionRun.ts";
import { withoutSecrets } from "../src/domain/openTabs.ts";
import { readRows, splitQuery, writeRows } from "../src/domain/requests.ts";
import { runTest, toPointer } from "../src/domain/responseTests.ts";
import { readRunData, roundEnvironment } from "../src/domain/runData.ts";

const reply = body => ({ url: "http://api.test/", status: 200, ms: 5, headers: [["Content-Type", "application/json"], ["X-Left", "41"]], body: JSON.stringify(body), truncated: false, binary: false, bytes: 10 });
const data = reply({ data: { items: [{ id: 7, name: "Tea", tags: ["hot", "new"], "a/b": 1 }], total: 3, next: null, ok: true, big: "12" } });
const passes = (path, op, value = "", from = "json") => runTest(data, { from, path, op, value }).passed;

test("response tests read JSON, headers and the body", () => {
  assert.equal(toPointer("$.data.items[0].id"), "/data/items/0/id");
  assert.equal(toPointer("/data/a~1b"), "/data/a~1b");
  assert.equal(toPointer(""), "");
  for (const row of [["data.items[0].id", "equals", "7"], ["/data/items/0/name", "equals", "Tea"], ["data.items[0].name", "not", "Milk"], ["data.items[0].tags", "contains", "hot"],
    ["data.items[0].name", "contains", "ea"], ["data.total", "above", "2"], ["data.total", "below", "3.5"], ["data.big", "above", "11"], ["data.items", "type", "array"], ["data.next", "type", "null"],
    ["data.next", "equals", "null"], ["data.next", "exists"], ["data.gone", "missing"], ["data.ok", "equals", "true"], ["x-left", "above", "40", "header"], ["content-type", "contains", "json", "header"], ["", "contains", "Tea", "body"]])
    assert.ok(passes(...row), row.join(" "));
  for (const row of [["data.items[0].id", "equals", "8"], ["data.gone", "equals", ""], ["data.gone", "not", "1"], ["data.next", "missing"], ["data.items[0].name", "above", "1"], ["data.next", "below", "1"],
    ["data.total", "type", "string"], ["data.total", "above", ""], ["data.items[0].tags", "contains", "ho"], ["", "contains", "", "body"], ["bad name", "exists", "", "header"]])
    assert.ok(!passes(...row), row.join(" "));
  assert.match(runTest(data, { from: "json", path: "data.total", op: "equals", value: "4" }).label, /data\.total equals 4\. It is 3\./);
  assert.equal(runTest({ ...data, body: "<p>" }, { from: "json", path: "a", op: "missing", value: "" }).passed, false);
});

const base = { method: "GET", url: "http://api.test/x", params: [], headers: [], format: "none", body: "" };
test("tests are saved, shared and never keep a secret", () => {
  const tests = [{ from: "json", path: "data.total", op: "above", value: "1" }];
  const template = templateOf({ ...base, tests });
  const lib = { ...emptyLibrary(), groups: [{ id: "g", name: "Shop", parent: "" }], requests: [{ ...template, id: "r", name: "List", group: "g" }] };
  assert.deepEqual(importData(exportData(lib, "g")).requests[0].tests, tests);
  assert.throws(() => validate({ ...lib, requests: [{ ...lib.requests[0], tests: [{ ...tests[0], op: "run" }] }] }), /tests/);
  const secret = { ...base, tests: [{ from: "json", path: "user.token", op: "equals", value: "abc123" }] };
  assert.throws(() => reviewTemplate(secret), /credential/);
  assert.equal(withoutSecrets(secret).tests[0].value, "");
  assert.doesNotThrow(() => reviewTemplate({ ...base, tests: [{ from: "json", path: "token", op: "type", value: "string" }] }));
});

test("dynamic values are new each time and stay out of the server name", () => {
  assert.match(interpolate("{{$guid}}"), /^[0-9a-f-]{36}$/);
  assert.notEqual(interpolate("{{$guid}}"), interpolate("{{$guid}}"));
  assert.match(interpolate("{{ $timestamp }}"), /^\d{10}$/);
  assert.match(interpolate("{{$randomEmail}}"), /^[a-z]+\d+@example\.com$/);
  assert.throws(() => interpolate("{{$nothing}}"), /not a known/);
  assert.equal(destination("http://{{$randomWord}}.test/a"), "");
  assert.equal(destination("http://api.test/{{$guid}}"), "http://api.test");
  assert.deepEqual(variableIssues({ ...base, url: "http://api.test/{{$guid}}" }, null), []);
  assert.equal(variableIssues({ ...base, url: "http://{{$randomWord}}/x" }, null).length, 1);
});

test("a typed query moves to the parameter rows", () => {
  assert.deepEqual(splitQuery("http://a/x?page=2&q=red+tea&u=%2F{{v}}", [["", ""]]), { url: "http://a/x", params: [["page", "2"], ["q", "red tea"], ["u", "/{{v}}"]], disabled: [] });
  assert.deepEqual(splitQuery("http://a/x?page=2&page=3", [["page", "1"], ["page", "9"], ["z", ""]], [1]), { url: "http://a/x", params: [["page", "2"], ["page", "9"], ["z", ""], ["page", "3"]], disabled: [1] });
  for (const url of ["http://a/x", "http://a/x?", "http://a/x?flag", "http://a/x?=1", "http://a/x?a=%E0%A4%A"]) assert.equal(splitQuery(url, []), undefined, url);
});

test("bulk edit keeps names, values and switched off rows", () => {
  const rows = [["Accept", "text/html"], ["Link", "http://a:1/b"], ["X", ""]];
  assert.deepEqual(readRows(writeRows(rows, [1]), 64), { rows, disabled: [1] });
  assert.deepEqual(readRows("\n\n", 64), { rows: [["", ""]], disabled: [] });
  assert.equal(readRows("a: 1\nb: 2\nc: 3", 2).rows.length, 2);
});

test("a data file gives each round its own variables", async () => {
  assert.deepEqual(readRunData('\uFEFFid,name\r\n1,"Tea, ""hot"""\r\n2,Milk\r\n'), [{ id: "1", name: 'Tea, "hot"' }, { id: "2", name: "Milk" }]);
  assert.deepEqual(readRunData('[{"id":1,"ok":true}]'), [{ id: "1", ok: "true" }]);
  for (const [text, message] of [["", /empty/], ["id", /no rows/], ["id,id\n1,2", /same name/], ["id\n1,2", /Row 1/], ["1d\n2", /column names/], ['id\n"1', /quote/], ["{}", /list/], ["id\n" + "1\n".repeat(101), /100 rows/]])
    assert.throws(() => readRunData(text), message);
  const env = { id: "e", name: "Dev", variables: [{ key: "host", value: "http://api.test", secret: false }, { key: "id", value: "0", secret: false }] };
  const request = { ...base, id: "r", name: "Get", group: "g", url: "{{host}}/items?id={{id}}", tests: [{ from: "json", path: "id", op: "equals", value: "1" }] };
  const seen = [], results = [];
  for (const row of readRunData("id\n1\n2"))
    await executeRun(planRun([{ request, values: {} }], roundEnvironment(env, row), []), async draft => { seen.push(draft.url); return reply({ id: Number(draft.url.at(-1)) }); }, new AbortController().signal, r => results.push(r.result));
  assert.deepEqual(seen, ["http://api.test/items?id=1", "http://api.test/items?id=2"]);
  assert.deepEqual(results, ["Passed", "Failed"]);
  assert.equal(env.variables[1].value, "0");
  assert.throws(() => planRun([{ request: { ...request, tests: [{ from: "json", path: "id", op: "above", value: "x" }] }, values: {} }], env, []), /number/);
});

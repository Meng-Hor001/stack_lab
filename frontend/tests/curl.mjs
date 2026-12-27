import assert from "node:assert/strict";
import test from "node:test";
import { readCurl, writeCode } from "../src/domain/curl.ts";
import { capture } from "../src/domain/captures.ts";
import { isGraphql, readGraphql, writeGraphql } from "../src/domain/graphql.ts";
import { emptyLibrary, exportData, importData, templateOf, validate } from "../src/domain/apiLibrary.ts";
import { executeRun, planRun } from "../src/domain/collectionRun.ts";

const reply = (data, status = 200) => ({ url: "http://api.test/", status, ms: 5, headers: [], body: JSON.stringify(data), truncated: false, binary: false, bytes: 1 });

test("reads a pasted curl command and keeps credentials apart", () => {
  const { template, auth } = readCurl(`curl -X PATCH 'http://127.0.0.1:18080/orders/1?full=1' \\
    -H 'Accept: application/json' -H 'Authorization: Bearer fixture' -H 'Content-Type: application/json' -d '{"status":"paid"}'`);
  assert.deepEqual(template, { method: "PATCH", url: "http://127.0.0.1:18080/orders/1?full=1", params: [], headers: [["Accept", "application/json"]],
    format: "json", body: '{"status":"paid"}' });
  assert.deepEqual(auth, { kind: "bearer", name: "", secret: "fixture", origin: "http://127.0.0.1:18080" });
  assert.equal(readCurl("curl -sSLXDELETE api.test/a").template.method, "DELETE");
  assert.deepEqual(readCurl("curl https://a:b@api.test/").auth, { kind: "basic", name: "a", secret: "b", origin: "https://api.test" });
  assert.equal(readCurl("curl '{{base}}/a' -u a:b", () => "http://api.test").auth.origin, "http://api.test");
  const sent = readCurl("curl api.test -d a=1 --data-urlencode 'b=x y'").template;
  assert.deepEqual([sent.method, sent.format, sent.form], ["POST", "form", [["a", "1"], ["b", "x y"]]]);
  assert.equal(readCurl("curl -G api.test/s -d q=1").template.url, "http://api.test/s?q=1");
  assert.deepEqual(readCurl("curl -k -b sid=1 api.test").notes, ["Certificates are always checked", "Cookies were left out"]);
});

test("refuses commands it cannot show faithfully", () => {
  for (const bad of ["wget api.test", "curl", "curl -d @file api.test", "curl -F a=b -d c api.test", "curl a.test b.test", "curl api.test | sh",
    "curl --proxy http://x api.test", "curl file:///etc/passwd", "curl -X TRACE api.test", "curl -H"]) assert.throws(() => readCurl(bad), bad);
});

test("copied code never holds a credential and survives a round trip", () => {
  const draft = { id: "1", method: "POST", url: "http://api.test/a", params: [["q", "it's"]], headers: [["X-A", "1"]], format: "json", body: `{"a":"it's"}`,
    auth: { kind: "bearer", name: "", secret: "fixture", origin: "http://api.test" } };
  for (const language of ["cURL", "JavaScript", "Python"]) {
    const code = writeCode(language, draft);
    assert.doesNotMatch(code, /fixture/);
    assert.match(code, /YOUR_TOKEN/);
  }
  const { template } = readCurl(writeCode("cURL", draft));
  assert.equal(template.url, "http://api.test/a?q=it%27s");
  assert.equal(template.body, draft.body);
});

test("saves response values and marks secrets", () => {
  const { variables, saved, missing } = capture([{ key: "base", value: "x", secret: false }], reply({ customer: { id: 7 }, access_token: "t", list: [] }),
    [["/customer/id", "customer_id"], ["/access_token", "session"], ["/list", "list"], ["/none", "none"]]);
  assert.deepEqual(variables, [{ key: "base", value: "x", secret: false }, { key: "customer_id", value: "7", secret: false }, { key: "session", value: "t", secret: true }]);
  assert.deepEqual([saved, missing], [["customer_id", "session"], ["/list", "/none"]]);
});

test("a collection keeps its saved values through validation and export", () => {
  const template = templateOf({ method: "GET", url: "http://api.test/", params: [], headers: [], format: "none", body: "", captures: [["/id", "id"], ["", ""]] });
  assert.deepEqual(template.captures, [["/id", "id"]]);
  const lib = { ...emptyLibrary(), groups: [{ id: "g", name: "G", parent: "" }], requests: [{ id: "r", name: "R", group: "g", ...template }] };
  assert.deepEqual(importData(exportData(lib, "g")).requests[0].captures, [["/id", "id"]]);
  for (const captures of [[["id", "id"]], [["/id", "1x"]], Array(17).fill(["/id", "id"])])
    assert.throws(() => validate({ ...lib, requests: [{ ...lib.requests[0], captures }] }));
});

test("a run passes saved values to later requests but never to the address", async () => {
  const request = (id, url, captures) => ({ values: {}, request: { id, name: id, group: "g", method: "GET", url, params: [], headers: [], format: "none", body: "", captures } });
  const env = { id: "e", name: "E", variables: [] };
  const run = async (steps, first) => {
    const seen = [], results = [];
    await executeRun(planRun(steps, env, []), async draft => { seen.push(draft.url); return reply(first); }, new AbortController().signal, row => results.push(row.result));
    return { seen, results };
  };
  assert.deepEqual(await run([request("a", "http://api.test/a", [["/id", "id"]]), request("b", "http://api.test/b?id={{id}}")], { id: 9 }),
    { seen: ["http://api.test/a", "http://api.test/b?id=9"], results: ["Passed", "Passed"] });
  const moved = await run([request("a", "http://api.test/a", [["/id", "id"]]), request("b", "http://{{id}}/b")], { id: "evil.test" });
  assert.deepEqual(moved.seen, ["http://api.test/a"]);
  assert.deepEqual(env.variables, []);
});

test("graphql bodies", () => {
  const body = writeGraphql({ query: "query($id:ID){order(id:$id){id}}", variables: '{"id":1}' });
  assert.deepEqual(JSON.parse(readGraphql(body).variables), { id: 1 });
  assert.equal(isGraphql({ method: "POST", format: "json", body }), true);
  assert.equal(readGraphql('{"query":"a","other":1}'), undefined);
  assert.throws(() => writeGraphql({ query: "", variables: "[1]" }));
});

test("commands copied for Command Prompt and PowerShell are read", () => {
  const cmd = String.raw`curl ^"http://api.test/orders?q=a^%^20b^" ^
  -X ^"POST^" ^
  -H ^"content-type: application/json^" ^
  --data-raw ^"^{^\^"name^\^":^\^"a ^& b $5^\^",^\^"n^\^":1^}^"`;
  const { template } = readCurl(cmd);
  assert.deepEqual([template.method, template.url, template.format], ["POST", "http://api.test/orders?q=a%20b", "json"]);
  assert.deepEqual(JSON.parse(template.body), { name: "a & b $5", n: 1 });
  assert.equal(readCurl("PS C:\\Users\\me> curl.exe http://api.test/a `\r\n  -H 'Accept: text/plain'").template.headers[0][1], "text/plain");
  assert.equal(readCurl("C:\\Users\\me>curl http://api.test/a").template.url, "http://api.test/a");
});

test("typed credential headers never appear in copied code", () => {
  const draft = { id: "x", method: "GET", url: "http://api.test/", params: [], format: "none", body: "", auth: null,
    headers: [["Authorization", "Bearer fixture"], ["Cookie", "a=fixture"], ["X-API-Key", "fixture"]] };
  for (const language of ["cURL", "JavaScript", "Python"]) assert.doesNotMatch(writeCode(language, draft), /fixture/);
});

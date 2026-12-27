import test from "node:test";
import assert from "node:assert/strict";
import { fillPath, pathValue, prepare, webAddress, pathShape, historyEntry, originOf, methods } from "../src/domain/requests.ts";
import { demoInventory } from "../src/demo/containers.ts";
import { simulateHttp } from "../src/demo/requests.ts";
import { desktopClient } from "../src/ipc/client.ts";

const url = "http://127.0.0.1:18080/health";
const draft = {
  id: "test", url, method: "GET", format: "none", body: "unused",
  headers: [["", ""]], params: [["tag", "a b"], ["tag", "c&d"]], auth: null,
};

test("demo responds only for published services and preserves repeated query keys", async () => {
  const { rows } = await demoInventory().inventory();
  const ready = prepare(draft);
  assert.equal(ready.body, "");
  assert.deepEqual(ready.headers, []);
  assert.equal(methods.length, 7);
  const response = simulateHttp(ready, rows);
  assert.equal(response.status, 200);
  assert.equal(response.url, url + "?tag=a+b&tag=c%26d");
  assert.equal(simulateHttp({ ...ready, method: "HEAD" }, rows).bytes, 0);
  assert.equal(simulateHttp({ ...ready, url: url + "/missing" }, rows).status, 404);
  assert.throws(() => simulateHttp({ ...ready, url: "https://example.test" }, rows));
});

test("editor checks JSON and credential origins before submission", () => {
  const auth = { kind: "bearer", name: "", secret: "dummy", origin: originOf(url) };
  assert.equal(prepare({ ...draft, auth }).auth, auth);
  assert.throws(() => prepare({ ...draft, auth, url: url.replace("18080", "18081") }));
  assert.throws(() => prepare({ ...draft, format: "json", body: "{" }));
  assert.throws(() => prepare({ ...draft, headers: [["", "value"]] }));
});

test("history stores only time, status, method and origin", () => {
  const entry = historyEntry("GET", { url: url + "/secret?token=dummy", body: "private", status: 404 });
  assert.deepEqual(Object.keys(entry).sort(), ["method", "origin", "status", "time"]);
  assert.equal(entry.origin, "http://127.0.0.1:18080");
  assert.equal(entry.status, 404);
});

test("send and cancel use the same request id and no Docker command", async () => {
  const calls = [];
  const client = desktopClient({ invoke: async (...args) => calls.push(args) }, "native", false);
  await client.sendRequest(draft);
  await client.cancelRequest(draft.id);
  assert.deepEqual(calls, [["send_request", { draft }], ["cancel_request", { id: draft.id }]]);
});

test("response search is literal, case insensitive and bounded", async () => {
  const { findOffsets } = await import("../src/domain/requests.ts");
  assert.deepEqual(findOffsets("A.b a.b axb", "a.b"), [0,4]);
  assert.deepEqual(findOffsets("[]()", "[]"), [0]);
  assert.deepEqual(findOffsets("example", ""), []);
  assert.equal(findOffsets("x".repeat(20000), "x").length, 1001);
});

import {matchesRequestId} from "../src/domain/requests.ts";
test("request correlation requires the exact field and value",()=>{
  const first=crypto.randomUUID(), second=crypto.randomUUID();
  assert.ok(matchesRequestId("INFO X-Request-ID="+first+" [stdout]",first));
  assert.ok(matchesRequestId(JSON.stringify({"x-request-id":second}),second));
  for (const line of ["GET /"+first,"X-Request-ID="+second,"other-x-request-id="+first,"X-Request-ID="+first+"a"])
    assert.ok(!matchesRequestId(line,first));
});

test("bare hosts use http and each URL problem is named",()=>{
  const send = address => prepare({...draft,url:address}).url;
  assert.equal(send("localhost:8080/orders"),"http://localhost:8080/orders");
  assert.equal(send(" http://localhost:8080/orders\n"),"http://localhost:8080/orders");
  assert.equal(send("[::1]:8080/a"),"http://[::1]:8080/a");
  assert.equal(send("https://example.test/a"),"https://example.test/a");
  assert.equal(webAddress("{{base_url}}/orders"),"{{base_url}}/orders");
  assert.equal(pathShape("localhost:8080/orders/{id}"),"/orders/:id");
  for (const [address,message] of [["",/Enter a request URL/],["/orders",/Add the server/],["kafka://localhost:9092",/Kafka does not use HTTP/],
    ["ftp://localhost",/instead of ftp/],["http://local host",/Remove spaces/],["http://localhost:99999",/server name and port/]])
    assert.throws(()=>send(address),message);
  const auth = {kind:"bearer",name:"",secret:"dummy",origin:"http://localhost:8080"};
  assert.equal(prepare({...draft,url:"localhost:8080/a",auth}).auth,auth);
  assert.throws(()=>prepare({...draft,url:"localhost:8081/a",auth}),/Review authentication/);
});

test("a login in the URL becomes Basic auth for that server only",()=>{
  for (const address of ["http://user:p%40ss@localhost:8080/a#part","user:p%40ss@localhost:8080/a"]) {
    const sent = prepare({...draft,url:address});
    assert.equal(sent.url,"http://localhost:8080/a");
    assert.deepEqual(sent.auth,{kind:"basic",name:"user",secret:"p@ss",origin:"http://localhost:8080"});
  }
  assert.equal(prepare({...draft,url:"https://api.test/a#part"}).url,"https://api.test/a");
  assert.equal(prepare({...draft,url:"http://localhost/a?mail=x@y.test"}).auth,null);
  assert.throws(()=>prepare({...draft,url:"http://user@localhost"}),/Add a password/);
  assert.throws(()=>prepare({...draft,url:"http://user:p@localhost",headers:[["Authorization","Bearer x"]]}),/Keep one/);
});

test("spaces after the server name are sent as %20",()=>{
  const send = address => prepare({...draft,url:address}).url;
  assert.equal(send("localhost:8080/my orders?name=John Smith"),"http://localhost:8080/my%20orders?name=John%20Smith");
  assert.equal(send("https://api.test?q=a b"),"https://api.test?q=a%20b");
  assert.equal(send("http://localhost/a%20b"),"http://localhost/a%20b");
  for (const bad of ["http://local host/a","local host/a","http://localhost/a\nb"]) assert.throws(()=>send(bad),/Remove spaces/);
  assert.equal(fillPath("http://localhost/users/{name}",{name:"John Smith"}),"http://localhost/users/John%20Smith");
  for (const bad of [" ","a ","a/b"," a"]) assert.ok(!pathValue(bad),bad);
});

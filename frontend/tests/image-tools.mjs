import assert from "node:assert/strict";
import test from "node:test";
import { buildArguments, hubReference, rankResults, shortCount, suggestTag, withTag } from "../src/domain/imageTools.ts";
import { emptyBook, mockAddress, mockSetup, newRoute, readBook, routeFromReply } from "../src/domain/mocks.ts";

test("build arguments are read line by line", () => {
  assert.deepEqual(buildArguments("VERSION=1.0\n\nNOTE=a=b c\n"), [["VERSION", "1.0"], ["NOTE", "a=b c"]]);
  assert.deepEqual(buildArguments(""), []);
  for (const bad of ["VERSION", "=1", "A B=1"]) assert.throws(() => buildArguments(bad));
});
test("a folder suggests a valid image name", () => {
  for (const [folder, tag] of [["/home/a/My Orders API", "my-orders-api"], ["C:\\work\\Shop_App", "shop_app"]])
    assert.equal(withTag(suggestTag(folder)).split(":")[0], tag, folder);
  assert.match(withTag(suggestTag("/home/a/!!!")), /^[a-z0-9][a-z0-9._/-]*:[\w.-]+$/);
  assert.equal(withTag("localhost:5000/app"), "localhost:5000/app:latest");
  assert.equal(withTag("app:2"), "app:2");
});
test("Docker Hub results become full references, official images first", () => {
  assert.equal(hubReference("redis", "7"), "docker.io/library/redis:7");
  assert.equal(hubReference("team/app", "1"), "docker.io/team/app:1");
  const row = (name, official, pulls) => ({ name, official, pulls, detail: "", size: 0, stars: 0 });
  assert.equal(rankResults([row("x/redis", false, 9e9), row("redis", true, 5)])[0].name, "redis");
  assert.match(shortCount(1_500_000), /1\.5\s?M/);
});
test("a response becomes a mock route without its credentials", () => {
  const reply = { status: 201, url: "http://localhost:8080/orders/7?token=DUMMY", body: '{"id":7}', ms: 1, timing: null, bytes: 8, truncated: false, binary: false,
    headers: [["Content-Type", "application/json; charset=utf-8"], ["Set-Cookie", "sid=DUMMY"], ["Content-Length", "8"], ["X-Total", "3"]] };
  const route = routeFromReply("GET", reply);
  assert.deepEqual([route.method, route.path, route.status, route.body], ["GET", "/orders/7", 201, '{"id":7}']);
  assert.ok(!JSON.stringify(route).includes("DUMMY"));
});
test("a mock book survives a restart and ignores damaged data", () => {
  const book = { ...emptyBook(), port: 4010, routes: [{ ...newRoute(), path: "/orders/:id", headers: "X-A: 1" }] };
  assert.deepEqual(readBook(JSON.stringify(book)), book);
  for (const bad of [null, "", "{", "[]", '{"routes":[1]}']) assert.deepEqual(readBook(bad).routes, []);
  assert.throws(() => mockSetup(readBook('{"routes":[{"path":1}]}'), "w1"), /Enter a path/);
  const setup = mockSetup(book, "w1");
  assert.equal(setup.owner, "w1");
  assert.deepEqual(setup.routes[0].headers, [["X-A", "1"]]);
  assert.ok(!mockAddress(4010, "/orders/:id").includes(":id"));
});

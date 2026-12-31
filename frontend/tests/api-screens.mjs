import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { demoHistory, demoLibrary, simulateHttp } from "../src/demo/requests.ts";
import { demoInventory } from "../src/demo/containers.ts";
import { issue } from "../src/demo/oauth.ts";
import { rpcAddress, simulateRpc } from "../src/demo/grpc.ts";
import { serialize, validate } from "../src/domain/apiLibrary.ts";
import { loopback, previewSchema } from "../src/domain/openapi.ts";
import { fillPath, pathNames, pathShape, pathValue, statusText } from "../src/domain/requests.ts";

test("path parameters fill the path only and never touch environment variables", () => {
  const url = "{{base_url}}/orders/{order_id}/lines/{line}?next={order_id}";
  assert.deepEqual(pathNames(url), ["order_id", "line"]);
  assert.equal(fillPath(url, {order_id:"7"}), "{{base_url}}/orders/7/lines/{line}?next={order_id}");
  for (const value of ["", "..", "a/b", "?q", "{{token}}", "%2F"]) {
    assert.ok(!pathValue(value), value);
    assert.equal(fillPath("http://127.0.0.1/{id}", {id:value}), "http://127.0.0.1/{id}");
  }
  assert.equal(pathShape("http://127.0.0.1:1/orders/{order_id}?q=1"), "/orders/:order_id");
  assert.equal(statusText(404), "404 Not Found");
  assert.equal(statusText(299), "299");
});

test("schema import reads titles and only fetches from this machine", () => {
  for (const url of ["http://127.0.0.1:18080/openapi.json", "http://localhost/a", "http://[::1]:80/"]) assert.ok(loopback(url), url);
  for (const url of ["https://example.com/", "http://127.0.0.1.example.com/", "http://10.0.0.1/", "file:///etc/passwd", ""]) assert.ok(!loopback(url), url);
  const schema = previewSchema({url:"http://127.0.0.1/openapi.json", body:JSON.stringify({openapi:"3.1.0",info:{title:"A\nB"},
    paths:{"/a":{get:{summary:"List\u0000 a"}},"/b":{post:{}}}})});
  assert.equal(schema.title, "A B");
  assert.equal(schema.version, "3.1");
  assert.deepEqual(schema.operations.map(o => o.summary), ["List a", undefined]);
});

test("demo requests show every documented response state", async () => {
  const {rows} = await demoInventory().inventory();
  const send = (url, auth=null) => simulateHttp({method:"GET",params:[],url,auth}, rows);
  const origin = "http://127.0.0.1:18080";
  assert.deepEqual(JSON.parse(send(origin + "/orders/1").body), {id:1,status:"ready"});
  assert.throws(() => send("https://127.0.0.1:18080/health"), /TLS/);
  assert.throws(() => send(origin + "/slow"), /timed out/);
  assert.throws(() => JSON.parse(send(origin + "/broken").body));
  assert.equal(send(origin + "/large").truncated, true);
  assert.equal(send("https://api.stacklab.test/orders/1").status, 401);
  assert.equal(send("https://api.stacklab.test/orders/1", {kind:"bearer"}).status, 200);
  assert.doesNotThrow(() => serialize(validate(demoLibrary())));
  assert.ok(demoHistory().every(e => !/\d{2,}/.test(e.path)));
});

test("OAuth and gRPC demos return references and explicit failures", () => {
  const token = issue("code", "stacklab-desktop");
  assert.deepEqual(Object.keys(token).sort(), ["grant","lifetime","reference","until"]);
  assert.throws(() => issue("client", "someone-else"), /authentication failed/);
  assert.equal(simulateRpc(rpcAddress, '{"orderId":"1"}').code, 0);
  assert.equal(simulateRpc(rpcAddress, '{"orderId":"2"}').status, "NOT_FOUND");
  assert.equal(simulateRpc("other.test:443", '{"orderId":"1"}').status, "DEADLINE_EXCEEDED");
  assert.throws(() => simulateRpc(rpcAddress, "{"), /Invalid JSON/);
  assert.throws(() => simulateRpc(rpcAddress, "{}"), /orderId/);
});

test("desktop exposes native protocol clients and disables simulated clients", async t => {
  const vite = await createServer({
    root:fileURLToPath(new URL("../",import.meta.url)), configFile:false, esbuild:{jsx:"automatic"},
    server:{middlewareMode:true,ws:false,hmr:false,watch:null}, optimizeDeps:{noDiscovery:true},
  });
  const old = globalThis.window;
  t.after(async () => { globalThis.window = old; await vite.close(); });
  globalThis.window = {location:{search:""},__TAURI__:{core:{}},sessionStorage:{getItem:()=>null}};
  const { GrpcClient } = await vite.ssrLoadModule("/src/components/GrpcClient.tsx");
  const { OAuthPage } = await vite.ssrLoadModule("/src/components/OAuthPage.tsx");
  const { HttpResponse } = await vite.ssrLoadModule("/src/components/HttpResponse.tsx");
  const {LiveGrpc}=await vite.ssrLoadModule("/src/components/LiveProtocols.tsx");
  const {StreamClient}=await vite.ssrLoadModule("/src/components/StreamClient.tsx");
  assert.match(renderToStaticMarkup(h(LiveGrpc,{workspace:"w"})),/accept="\.proto"/);
  const {OAuthForm,JwtForm,emptySignIn}=await vite.ssrLoadModule("/src/components/SignIn.tsx");
  const { AuthPanel } = await vite.ssrLoadModule("/src/components/AuthPanel.tsx");
  assert.match(renderToStaticMarkup(h(OAuthForm,{draft:emptySignIn,origin:"https://a.test"})),/Client credentials.*Token URL.*disabled="">Get token/s);
  assert.match(renderToStaticMarkup(h(JwtForm,{draft:emptySignIn})),/HS256.*disabled="">Create token/s);
  const panel = renderToStaticMarkup(h(AuthPanel,{origin:"https://a.test",auth:null,credential:"",kind:"oauth",signIn:h("i",null,"form")}));
  assert.match(panel,/OAuth 2\.0.*<i>form<\/i>/s);
  assert.match(renderToStaticMarkup(h(StreamClient,{workspace:"w"})),/Stream URL.*Connect/s);
  const rpc = renderToStaticMarkup(h(GrpcClient,{stacked:false}));
  assert.match(rpc, /gRPC calls are not available yet/);
  assert.match(rpc, /disabled="">Invoke/);
  assert.match(renderToStaticMarkup(h(OAuthPage,{state:{grant:"code"}})), /not available yet.*disabled="">Authorize in browser/s);
  const fail = error => renderToStaticMarkup(h(HttpResponse,{error,pending:false}));
  assert.match(fail("TLS verification failed. Check the certificate and hostname."), /Certificate verification failed/);
  assert.match(fail("Request timed out. Check the service before retrying."), /Timed out 120 s/);
  assert.match(fail("HTTP request failed. Check the address and service."), /Request failed.*Check the address and service/s);
});

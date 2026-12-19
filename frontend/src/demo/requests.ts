import type { Draft, HistoryEntry, Reply } from "../domain/requests";
import type { Library, Saved } from "../domain/apiLibrary";
import type { Container } from "../domain/containers";

export const example = [
  "10:41:08.311   INFO   Started server process [1]",
  "10:41:08.312   INFO   Waiting for application startup.",
  "10:41:08.314   INFO   Application startup complete.",
  "10:41:08.316   INFO   Uvicorn running on 0.0.0.0:8000",
  "10:42:17.443   INFO   GET /health HTTP/1.1 200 OK",
  "10:42:31.087   INFO   GET /orders/1 HTTP/1.1 200 OK",
  "10:42:44.902   INFO   GET /openapi.json HTTP/1.1 200 OK",
  "10:43:02.516   WARN   GET /orders/99 HTTP/1.1 404 Not Found",
  "10:43:20.140   INFO   GET /health HTTP/1.1 200 OK",
];

export function fixtureService(row?: Container) {
  return row?.id.startsWith("8f2c9a14d7b1");
}

export function demoRequest(row: Container, method: string, url: string) {
  if (row.state !== "running" ||
      !row.ports.some(p => url.startsWith("http://127.0.0.1:" + p.host + "/"))) return null;
  const ok = fixtureService(row) && method === "GET" && url === "http://127.0.0.1:18080/health";
  return {
    status: ok ? "200 OK" : "404 Not Found",
    log: new Date().toISOString().slice(11, 23) + "   INFO   " + method + " request " + (ok ? "200" : "404"),
  };
}


const origin = "http://127.0.0.1:18080";
const schema = {
  openapi: "3.1.0", info: { title: "StackLab fixture API", version: "1" },
  paths: {
    "/health": { get: { summary: "Check service availability", responses: { "200": { description: "Healthy" } } } },
    "/orders/{order_id}": { get: {
      summary: "Retrieve an order",
      parameters: [{ name: "order_id", in: "path", required: true, schema: { type: "integer" } }],
      responses: { "200": { description: "Order" }, "404": { description: "Missing order" } },
    } },
  },
};

/** Saved requests shown when the demo opens. */
export function demoLibrary(): Library {
  const target = { engine: "local" as const, server: "demo", container: "8f2c9a14d7b1".padEnd(64, "0"),
    port: { host: "18080", target: "8000/tcp", ip: "127.0.0.1" } };
  const request = (id: string, name: string, path: string): Saved => ({ id, name, group: "orders", target, method: "GET",
    url: origin + path, params: [], headers: [["Accept", "application/json"]], format: "none", body: "" });
  return {
    groups: [{ id: "orders", name: "Orders", parent: "" }],
    requests: [request("health", "Health check", "/health"), request("order", "Get order", "/orders/{order_id}"),
      request("schema", "OpenAPI schema", "/openapi.json")],
    environments: [{ id: "development-env", name: "Development", variables: [{ key: "base_url", value: origin, secret: false }] }],
    active: "development-env",
  };
}

export function demoHistory(): HistoryEntry[] {
  const now = Date.now();
  return [
    { method: "GET", origin, path: "/health", status: 200, start: now - 90000, ms: 23 },
    { method: "GET", origin, path: "/orders/:order_id", status: 404, start: now - 124000, ms: 28 },
  ];
}

/** Signed-in test endpoint used by the OAuth demo. It never leaves the window. */
export const secureOrigin = "https://api.stacklab.test";

export function simulateHttp(draft: Draft, rows: Container[]): Reply {
  const url = new URL(draft.url);
  for (const [name, value] of draft.params) url.searchParams.append(name, value);
  const secure = url.origin === secureOrigin;
  const row = rows.find(r => r.state === "running" && r.ports.some(p =>
    p.target.endsWith("/tcp") && url.host === "127.0.0.1:" + p.host));
  if (row && url.protocol === "https:") throw Error("TLS verification failed. Check the certificate and hostname.");
  if (!row && !secure) throw Error("No running demo service at this address.");
  const known = secure || !!fixtureService(row);
  const signedIn = !secure || draft.auth?.kind === "bearer";
  if (known && url.pathname === "/slow") throw Error("Request timed out. Check the service before retrying.");
  const data = url.pathname === "/openapi.json" && !secure ? schema :
    url.pathname === "/orders/1" ? { id: 1, status: "ready" } :
    url.pathname === "/health" ? { status: "ok" } : null;
  const found = known && signedIn && data && ["GET", "HEAD"].includes(draft.method);
  const broken = known && url.pathname === "/broken";
  const large = known && url.pathname === "/large";
  const full = found ? JSON.stringify(data) : broken ? '{"status": "ready"' : large ? '{"items":[' + '{"id":1,"status":"ready"},'.repeat(400) :
    JSON.stringify({ detail: !signedIn ? "Sign in required" : known && url.pathname.startsWith("/orders/") ? "Order missing" : "Not found" });
  const body = draft.method === "HEAD" ? "" : full;
  const ok = found || broken || large;
  return { status: ok ? 200 : signedIn ? 404 : 401, url: url.href, body, ms: secure ? 31 : ok ? 23 : 28, headers: [["Content-Type", "application/json"]],
    bytes: large ? 1048576 : new TextEncoder().encode(body).length, truncated: large, binary: false };
}

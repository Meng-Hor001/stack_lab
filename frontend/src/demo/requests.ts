import type { Draft, Reply } from "../domain/requests";
import type { Container } from "../domain/containers";

export const example = [
  "10:41:08.311   INFO   Started server process [1]",
  "10:41:08.312   INFO   Waiting for application startup.",
  "10:41:08.314   INFO   Application startup complete.",
  "10:41:08.316   INFO   Uvicorn running on 0.0.0.0:8000",
  "10:42:17.443   INFO   GET /health HTTP/1.1 200 OK",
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


const schema = {
  openapi: "3.1.0", info: { title: "Orders", version: "1" },
  paths: {
    "/orders/{id}": { get: {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
      responses: { "200": { description: "Order" }, "404": { description: "Missing order" } },
    } },
    "/health": { get: { responses: { "200": { description: "Healthy" } } } },
  },
};

export function simulateHttp(draft: Draft, rows: Container[]): Reply {
  const url = new URL(draft.url);
  for (const [name, value] of draft.params) url.searchParams.append(name, value);
  const row = rows.find(r => r.state === "running" && r.ports.some(p =>
    p.target.endsWith("/tcp") && url.origin === "http://127.0.0.1:" + p.host));
  if (!row) throw Error("No running demo service at this address.");
  const data = url.pathname === "/openapi.json" ? schema :
    url.pathname === "/orders/1" ? { id: 1, status: "confirmed" } :
    url.pathname === "/health" ? { status: "ok" } : null;
  const ok = fixtureService(row) && data && ["GET", "HEAD"].includes(draft.method);
  const body = draft.method === "HEAD" ? "" : JSON.stringify(ok ? data : { error: "Not found" });
  return { status: ok ? 200 : 404, url: url.href, body, ms: 8, headers: [["Content-Type", "application/json"]],
    bytes: new TextEncoder().encode(body).length, truncated: false, binary: false };
}

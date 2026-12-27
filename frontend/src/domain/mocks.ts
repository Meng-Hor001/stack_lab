import { safeBody } from "./openTabs.ts";

export type MockRoute = { id: string; method: string; path: string; status: number; content: string; headers: string; body: string; delay: number };
export type MockBook = { port: number; cors: boolean; routes: MockRoute[] };
type WireRoute = Omit<MockRoute, "id" | "headers"> & { headers: [string, string][] };
export type MockSetup = { port: number; owner: string; cors: boolean; routes: WireRoute[] };
export type MockAction = { kind: "start"; setup: MockSetup } | { kind: "stop" } | { kind: "status" };
export type MockHit = { time: number; method: string; path: string; status: number; matched: boolean };
export type MockStatus = { port: number | null; owner: string; total: number; hits: MockHit[] };

export const mockMethods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "ANY"];
const json = "application/json";
export const emptyBook = (): MockBook => ({ port: 4010, cors: true, routes: [] });
export const newRoute = (over: Partial<MockRoute> = {}): MockRoute =>
  ({ id: crypto.randomUUID(), method: "GET", path: "/", status: 200, content: json, headers: "", body: "", delay: 0, ...over });
export const sampleRoute = () => newRoute({ path: "/orders/:id", body: '{\n  "id": "{{path.id}}",\n  "status": "paid"\n}' });

/** A route that repeats a real reply. Values that look like credentials are left out. */
export function routeFromReply(method: string, reply: { url: string; status: number; body: string; headers: [string, string][] }): MockRoute {
  let path = "/";
  try { path = new URL(reply.url).pathname; } catch { /* Keep the root path. */ }
  return newRoute({ method: mockMethods.includes(method) ? method : "ANY", path, status: reply.status >= 200 && reply.status <= 599 ? reply.status : 200,
    content: reply.headers.find(([name]) => name.toLowerCase() === "content-type")?.[1] ?? "", body: safeBody(reply.body) });
}

export function readBook(data: string | null | undefined): MockBook {
  let saved: Partial<MockBook>;
  try { saved = JSON.parse(data ?? "") ?? {}; } catch { return emptyBook(); }
  const text = (value: unknown) => typeof value === "string" ? value : "";
  const number = (value: unknown, other: number) => typeof value === "number" && Number.isFinite(value) ? value : other;
  return { port: number(saved.port, 4010), cors: saved.cors !== false,
    routes: (Array.isArray(saved.routes) ? saved.routes : []).filter(route => route && typeof route === "object").slice(0, 200).map(route => newRoute({
      ...(text(route.id) ? { id: route.id } : {}), method: mockMethods.includes(route.method) ? route.method : "GET", path: text(route.path),
      status: number(route.status, 200), content: text(route.content), headers: text(route.headers), body: text(route.body), delay: number(route.delay, 0) })) };
}

/** What the desktop needs. Throws the first problem in words. The desktop checks everything again. */
export function mockSetup(book: MockBook, owner: string): MockSetup {
  if (!Number.isInteger(book.port) || book.port < 1024 || book.port > 65535) throw Error("Use a port from 1024 to 65535.");
  return { port: book.port, owner, cors: book.cors, routes: book.routes.map(({ id: _, headers, ...route }) => {
    const name = route.method + " " + (route.path || "(no path)");
    if (!/^\/[^\s?#]*$/.test(route.path)) throw Error("Enter a path such as /orders/:id for " + name + ".");
    if (!Number.isInteger(route.status) || route.status < 200 || route.status > 599) throw Error("Use a status from 200 to 599 for " + name + ".");
    if (!Number.isInteger(route.delay) || route.delay < 0 || route.delay > 60000) throw Error("Use a delay from 0 to 60000 ms for " + name + ".");
    return { ...route, content: route.content.trim(), headers: headers.split("\n").filter(line => line.trim()).map((line): [string, string] => {
      const at = line.indexOf(":");
      if (at < 1) throw Error("Write each header of " + name + " as Name: value.");
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    }) };
  }) };
}
/** The address of a route with sample values, ready to send. */
export const mockAddress = (port: number, path: string) =>
  "http://127.0.0.1:" + port + path.replace(/:[^/]+|\{[^/}]+\}/g, "1").replace(/\*$/, "example");

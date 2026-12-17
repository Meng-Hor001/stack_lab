import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("Overview renders demo, empty, refreshing, stale and cleared states", async t => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const vite = await createServer({
    root, configFile: false, esbuild: { jsx: "automatic" },
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  globalThis.window = { location: { search: "?demo=1" }, sessionStorage: { getItem: () => null } };
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else delete globalThis.window;
  });
  const { WorkspaceContext } = await vite.ssrLoadModule("/src/state/Workspaces.tsx");
  const { Overview } = await vite.ssrLoadModule("/src/screens/Overview.tsx");
  const { inventory } = await vite.ssrLoadModule("/src/inventory.ts");
  const { rows } = await inventory();
  const current = { id: "development", name: "Development" };
  const data = { items: [current], active: current.id, pins: [] };
  const server = "Local Docker";
  function show(overrides = {}) {
    return renderToStaticMarkup(h(WorkspaceContext.Provider, { value: { current, data, pending: false, error: "" } },
      h(Overview, { rows, header: { server, busy: false }, time: "10:42:18", snapshotServer: server, error: "", ...overrides })));
  }

  const { App } = await vite.ssrLoadModule("/src/App.tsx");
  const app = renderToStaticMarkup(h(WorkspaceContext.Provider,
    { value: { current, data, pending: false, error: "" } }, h(App)));
  const nav = app.match(/<nav[^>]*>.*?<\/nav>/s)?.[0] ?? "";
  assert.match(nav, /Containers/);
  assert.match(nav, /Engine Center/);
  assert.match(nav, /Overview/);
  for (const page of ["Images", "Networks", "Volumes", "API client"]) {
    assert.ok(nav.includes(page + " · Preview"));
  }
  assert.doesNotMatch(nav, /Settings|Kiri/);
  const { ResourceView } = await vite.ssrLoadModule("/src/screens/ResourceView.tsx");
  const { ApiClient } = await vite.ssrLoadModule("/src/screens/ApiClient.tsx");
  const header = { server, busy:false, sources:[] };
  for (const screen of [h(ApiClient, {header, rows, selected:""}), h(ResourceView, {page:"Images", header})]) {
    const html = renderToStaticMarkup(h(WorkspaceContext.Provider, {value:{current,data}}, screen));
    assert.match(html, /<main[^>]*>.*Preview/s);
  }
  const { Containers } = await vite.ssrLoadModule("/src/screens/Containers.tsx");
  const { rowKey } = await vite.ssrLoadModule("/src/domain/runtimes.ts");
  const list = id => renderToStaticMarkup(h(WorkspaceContext.Provider, {value:{current,data}},
    h(Containers, {page:"Containers", state:{...header, failures:[], rows, id, q:"", status:""}})));
  assert.doesNotMatch(list(""), /Container health|Container details/);
  const selected = list(rowKey(rows[0]));
  assert.match(selected, /Container health/);
  assert.match(selected, /Container details/);
  assert.match(selected, /Close container details and health/);
  assert.match(app, /About StackLab/);
  const { EnginePicker } = await vite.ssrLoadModule("/src/screens/EnginePicker.tsx");
  assert.match(renderToStaticMarkup(h(EnginePicker)), /Review connection/);
  assert.doesNotMatch(app, /Preview only/);

  const normal = show();
  for (const label of ["All containers", "Running", "Unhealthy", "CPU", "RAM", "Disk", "Host network", "Local workstation", "Recently created", "stacklab-qa-api"]) {
    assert.ok(normal.includes(label), label);
  }
  assert.match(show({ rows: [] }), /No containers yet/);
  assert.match(show({ header: { server, busy: true } }), /Refreshing overview/);
  assert.match(show({ header: { server: "", busy: false } }), /Stale snapshot/);
  const empty = show({ rows: [] });
  for (const label of ["Open SSH", "Docker resources", "0 containers", "Network activity", "View Docker networks", "API client activity", "Open API Client", "SSH access", "Connect over SSH"]) {
    assert.ok(empty.includes(label), label);
  }
  assert.doesNotMatch(empty, /Recently created/);
  assert.match(show({ header: {server, busy:false, failures:["Private Docker"]} }), /Unavailable · Private Docker/);
  assert.match(show({ rows: [{ ...rows[0], health: "unhealthy" }] }), /Unhealthy/);
  const icons = [...normal.matchAll(/src="(\/icons\/[^"]+)"/g)];
  assert.ok(icons.length > 0);
  for (const [, path] of icons) assert.ok(statSync(root + "public" + path).size > 0, path);
});

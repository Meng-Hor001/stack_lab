import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("new versions stay visible and automatic checks respect the saved choice", async t => {
  const vite = await createServer({ root: fileURLToPath(new URL("../", import.meta.url)), configFile: false, esbuild: { jsx: "automatic" },
    server: { middlewareMode: true, ws: false, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const saved = new Map();
  globalThis.window = { location: { search: "" }, sessionStorage: { getItem: () => null }, localStorage: { getItem: key => saved.get(key) ?? null },
    __TAURI__: { core: { invoke: async () => null } } };
  t.after(async () => { await vite.close(); if (previous) Object.defineProperty(globalThis, "window", previous); else delete globalThis.window; });
  const { UpdateCard } = await vite.ssrLoadModule("/src/components/Sidebar.tsx");
  const { useUpdates } = await vite.ssrLoadModule("/src/state/useUpdates.ts");
  const latest = { version: "9.0.0", notes: null, installable: true };
  const show = over => renderToStaticMarkup(h(UpdateCard, { updates: { latest, postponed: false, busy: false, ...over } }));
  assert.match(show(), /New version available.*v9\.0\.0.*Update now.*Later/s);
  assert.equal(show({ latest: null }), "");
  assert.equal(show({ postponed: true }), "");
  assert.match(show({ latest: { ...latest, installable: false } }), /View update/);
  assert.match(show({ progress: [50, 200] }), /25% downloaded/);
  assert.doesNotMatch(show({ progress: [50, 200] }), /Update now/);
  assert.match(show({ postponed: true, progress: [0, 0] }), /Ready to install/);
  const { UpdateConfirm } = await vite.ssrLoadModule("/src/components/About.tsx");
  const ask = over => renderToStaticMarkup(h(UpdateConfirm, { updates: { latest, ready: true, accepted: false, answer() {}, ...over } }));
  assert.match(ask(), /Install StackLab update.*v9\.0\.0.*Not now.*Install and restart/s);
  assert.doesNotMatch(ask({ ready: false }), /Install and restart/);
  assert.match(ask({ accepted: true }), /<button[^>]*disabled[^>]*>Installing…/);
  let automatic;
  const Probe = () => { automatic = useUpdates(() => true).automatic; return null; };
  for (const [value, expected] of [[undefined, true], ["yes", true], ["no", false]]) {
    if (value) saved.set("stacklab.checkUpdates", value); else saved.clear();
    renderToStaticMarkup(h(Probe));
    assert.equal(automatic, expected);
  }
});

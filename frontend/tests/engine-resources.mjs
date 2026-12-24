import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("engine limits send only memory and CPUs", async () => {
  const calls = [];
  globalThis.window = { navigator: { userAgent: "Macintosh" }, localStorage: { getItem: () => "native" },
    __TAURI__: { core: { invoke: async (...args) => { calls.push(args); return null; } } } };
  const api = await import("../src/inventory.ts?resources");
  assert.equal(await api.engineResources(), null);
  await api.setEngineResources({ memory: 2, cpus: 4 });
  assert.deepEqual(calls, [["engine_resources"], ["set_engine_resources", { limits: { memory: 2, cpus: 4 } }]]);
});

test("resource limits explain what applying them affects", async t => {
  const vite = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)), configFile: false, esbuild: { jsx: "automatic" },
    server: { middlewareMode: true, ws: false, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  globalThis.window = { location: { search: "?demo=1" }, sessionStorage: { getItem: () => null } };
  const { ResourceLimits, chosen, presets } = await vite.ssrLoadModule("/src/components/EngineResources.tsx");
  const base = { memory: 7936, cpus: 8, host_memory: 16384, host_cpus: 8, running: true, shared: false };
  const show = (over, draft = {}, busy = false) => renderToStaticMarkup(h(ResourceLimits, { current: { ...base, ...over }, draft, busy, edit() {}, apply() {} }));
  assert.deepEqual(chosen({ ...base, memory: 16000, host_memory: 16200 }, { cpus: 2 }), { memory: 15, cpus: 2 });
  // Memory is reported a little under what is installed. Presets still land on round amounts.
  assert.deepEqual(presets({ ...base, host_memory: 15258 }), [["Light", { memory: 4, cpus: 2 }], ["Balanced", { memory: 8, cpus: 4 }], ["Heavy", { memory: 12, cpus: 6 }]]);
  for (const [, limits] of presets({ ...base, host_memory: 1900, host_cpus: 1 })) assert.ok(limits.memory === 1 && limits.cpus === 1);
  const same = show({});
  // The real value is shown until it is changed, even when it is not a whole number.
  assert.match(same, /7\.8 GB/);
  assert.match(same, /In use now/);
  assert.doesNotMatch(same, /settings-save/);
  assert.doesNotMatch(same, /WSL/);
  const mac = show({}, { memory: 2 });
  assert.match(mac, /<output[^>]*>2 GB<\/output>/);
  assert.match(mac, /Restarts the engine/);
  assert.match(mac, /Save and restart/);
  assert.match(show({ live: true, memory: 4096, cpus: 2 }, { memory: 8, cpus: 4 }), /Change from Light to Balanced\?.*Your containers keep running.*>Save</s);
  const tight = show({ host_memory: 15258 }, { memory: 13 });
  assert.match(tight, /Only 1\.9 GB would be left.*Use 12 GB/s);
  assert.doesNotMatch(show({ host_memory: 15258 }, { memory: 12, cpus: 6 }), /may freeze/);
  assert.match(show({ live: true, memory: 16384 }), /No limit/);
  const windows = show({ shared: true, running: false }, { memory: 2 });
  assert.match(windows, /Shared by everything in WSL 2/);
  assert.match(windows, /Save and restart/);
  assert.match(show({ running: false }, { cpus: 2 }), />Save</);
  const waiting = show({}, { memory: 2 }, true);
  assert.equal(waiting.match(/<button/g).length, waiting.match(/<button[^>]*disabled/g).length);
});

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

test("release notes show the changes without commands, links or policies", async () => {
  const { readNotes, pieces } = await import("../src/domain/releaseNotes.ts");
  const { readFile } = await import("node:fs/promises");
  const notes = await readFile(new URL("../../docs/releases/v0.1.0.md", import.meta.url), "utf8");
  const [intro, changes, ...rest] = readNotes(notes);
  assert.match(intro.text[0], /^\*\*Version numbers restart/);
  assert.equal(intro.text.length, 1, "install commands and their labels are left out");
  assert.deepEqual([changes.title, changes.items.length, changes.text], ["What is new", 10, []]);
  assert.equal(rest.length, 0);
  assert.deepEqual(readNotes("## Fixes\r\n- One\r\n  more\r\n- [Two](https://x.test) <img src=x>\r\n\r\n[Privacy policy](https://x.test)"),
    [{ title: "Fixes", text: [], items: ["One more", "Two <img src=x>"] }]);
  assert.deepEqual(readNotes(""), []);
  assert.deepEqual(pieces("Use **Logs** and `docker run`."), [{ text: "Use " }, { text: "Logs", kind: "strong" }, { text: " and " }, { text: "docker run", kind: "code" }, { text: "." }]);
});

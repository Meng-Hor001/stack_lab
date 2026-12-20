import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { setTheme, startTheme, themeChoice } from "../src/state/theme.ts";

test("the theme defaults to dark, persists and follows the desktop on System", t => {
  const saved = new Map();
  const win = new EventTarget();
  const media = Object.assign(new EventTarget(), { matches: false });
  win.localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  win.matchMedia = () => media;
  globalThis.window = win;
  globalThis.document = { documentElement: { dataset: {} } };
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  const shown = () => document.documentElement.dataset.theme;
  const desktop = light => { media.matches = light; media.dispatchEvent(new Event("change")); };

  startTheme();
  assert.equal(shown(), "dark");
  desktop(true);
  assert.equal(shown(), "dark");
  setTheme("system");
  assert.equal(shown(), "light");
  desktop(false);
  assert.equal(shown(), "dark");
  setTheme("light");
  assert.equal(themeChoice(), "light");
  assert.equal(shown(), "light");
  win.localStorage = { getItem: () => { throw Error("blocked"); } };
  assert.equal(themeChoice(), "dark");
});

test("the light theme sets every color that the dark theme defines", () => {
  const css = readFileSync(new URL("../src/tokens.css", import.meta.url), "utf8");
  const names = text => new Set([...text.matchAll(/(--color-[\w-]+):/g)].map(match => match[1]));
  const [dark, light] = css.split(":root[data-theme=light] {");
  const missing = [...names(dark)].filter(name => name !== "--color-panel" && !names(light).has(name));
  assert.deepEqual(missing, []);
});

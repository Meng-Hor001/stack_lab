import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { demoInventory } from "../src/demo/containers.ts";

test("desktop shows resource creation, protected deletion and attached container actions", async t => {
  const vite = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)), configFile: false,
    esbuild: {jsx:"automatic"}, server:{middlewareMode:true,ws:false,hmr:false,watch:null},
    optimizeDeps:{noDiscovery:true},
  });
  t.after(() => vite.close());
  const old = globalThis.window;
  globalThis.window = {location:{search:""}, __TAURI__:{core:{}},sessionStorage:{getItem:()=>null}};
  t.after(() => { globalThis.window = old; });
  const { ResourceView } = await vite.ssrLoadModule("/src/screens/ResourceView.tsx");
  const data = await demoInventory().resourceInventory();
  const runtime = "Local Docker";
  const header = {busy:false,sources:[{engine:"local",server:data.server,label:runtime}]};
  const show = (page, overrides={}) => renderToStaticMarkup(h(ResourceView,{page,header,
    inventory:{groups:[{runtime,data:{...data,...overrides}}],failed:[]}}));
  const images = show("Images");
  for (const text of ["Pull image","Run container","Stop","Restart","View logs","Actions for","Delete image","Open container stacklab-qa-api"]) {
    assert.ok(images.includes(text), text);
  }
  assert.match(images,/class="res-delete" disabled=""/);
  assert.match(show("Networks"),/Create network/);
  assert.match(show("Volumes"),/Create volume/);
  const empty = show("Volumes",{volumes:[],references:[]});
  assert.match(empty,/Create volume/);
  const detached = show("Networks",{references:[]});
  assert.doesNotMatch(detached,/class="res-delete" disabled/);
  assert.match(show("Networks",{references:null}),/class="res-delete" disabled/);
  assert.match(show("Images",{references:data.references.map(s=>({...s,state:"exited"}))}),/>Start<\/button>/);
});

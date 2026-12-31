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
  const header = {busy:false,sources:[{engine:"local",server:data.server,label:runtime,images:["alpine:3.21"]}]};
  const { resourceRows } = await vite.ssrLoadModule("/src/domain/resources.ts");
  const show = (page, overrides={}, open=true) => {
    const groups=[{runtime,data:{...data,...overrides}}];
    return renderToStaticMarkup(h(ResourceView,{page,header,inventory:{groups,failed:[]},
      initialKey:open ? resourceRows(groups,page)[0]?.key : ""}));
  };
  for (const page of ["Images","Volumes","Networks"]) {
    assert.doesNotMatch(show(page,{},false),/res-inspector|data-detail="true"|data-selected="true"/,page);
    assert.match(show(page),/res-inspector/,page);
    const title = "Select all deletable " + page.toLowerCase() + " matching filters";
    const master = html => html.match(/<input[^>]*>/g).find(input => input.includes(title));
    assert.match(master(show(page,{references:null})), /disabled/, page);
    assert.doesNotMatch(master(show(page,{references:[]})), /disabled/, page);
    assert.doesNotMatch(show(page), /Delete selected \(/, page);
  }
  const images = show("Images");
  for (const text of ["Download image","Add tag","Run container","Stop","Restart","View logs","Actions for","Delete image","Open container stacklab-qa-api"]) {
    assert.ok(images.includes(text), text);
  }
  assert.match(images,/class="res-delete" disabled=""/);
  assert.match(show("Networks"),/Create network/);
  const net = {id:"a".repeat(64),name:"qa",scope:"local",driver:"bridge",builtin:false};
  const member={...data.references[0],state:"running",networks:{qa:{network_id:net.id}}};
  const other={...data.references[1],state:"running",networks:{}};
  const live=show("Networks",{networks:[net],references:[member,other]});
  assert.match(live,/>Attach container</);
  assert.match(live,/>Detach</);
  assert.doesNotMatch(show("Networks",{networks:[{...net,builtin:true}]}),/>Attach container</);
  const { ResourceLinks }=await vite.ssrLoadModule("/src/components/ResourceLinks.tsx");
  const tree=renderToStaticMarkup(h(ResourceLinks,{row:{id:member.id,runtime:{server:data.server,label:runtime}},
    groups:[{runtime,data:{...data,networks:[net],references:[member]}}]}));
  assert.match(tree,/Image, volumes and networks/);
  assert.match(tree,/title="qa"/);
  const {ContainerDialog}=await vite.ssrLoadModule("/src/components/ContainerDialog.tsx");
  const source={label:runtime,engine:"local",images:["example:latest"]};
  const copyFrom={runtime:source,id:member.id,name:"worker",image:"example:latest",ports:[{ip:"127.0.0.1",host:"18080",target:"8000/tcp"}]};
  const panel=renderToStaticMarkup(h(ContainerDialog,{modal:"create",copyFrom,sources:[source],rows:[copyFrom],namedVolumes:["qa:/data:ro"]}));
  assert.match(panel,/Duplicate worker/);
  assert.match(panel,/worker-copy/);
  assert.match(panel,/Resource limits and restart/);
  assert.match(panel,/Startup command and working directory/);
  const settings=renderToStaticMarkup(h(ContainerDialog,{modal:"configure",row:{...copyFrom,limits:{cpu:500,memory:128,restart:"on-failure:3"}},sources:[source],rows:[copyFrom]}));
  for(const value of ["0.5","128","3"]) assert.ok(settings.includes('value="'+value+'"'));
  assert.match(settings,/Maximum retries/);
  assert.match(panel,/qa:\/data:ro/);
  assert.match(show("Volumes"),/Create volume/);
  assert.match(show("Volumes"),/Last backup: none yet/);
  assert.match(show("Volumes"),/>Browse files</);
  assert.doesNotMatch(images,/>Remove tag</);
  assert.match(show("Images",{images:[{...data.images[0],tags:["a:1","a:2"]}]}),/>Remove tag</);
  // Your own networks come first, and Docker's own ones say so.
  const mixed=show("Networks",{networks:[{...net,id:"b".repeat(64),name:"none",driver:"null",builtin:true},net],references:[member]},false);
  assert.ok(mixed.indexOf('title="qa"') < mixed.indexOf('title="none"'));
  assert.match(mixed,/Local Docker · Built-in/);
  assert.doesNotMatch(mixed,/>null</);
  assert.match(show("Volumes",{},false),/title="Volume">Volume</);
  assert.match(show("Volumes",{},false),/aria-label="Back up [^"]+"/);
  assert.match(show("Images",{},false),/aria-label="Run [^"]+"/);
  assert.match(show("Networks",{networks:[{...net,builtin:true},net],references:[member]},false),/aria-label="Delete qa" disabled=""/);
  for (const text of ["Load file","Save to file"]) assert.ok(images.includes(text), text);
  const empty = show("Volumes",{volumes:[],references:[]});
  assert.match(empty,/Create volume/);
  const detached = show("Networks",{references:[]});
  assert.doesNotMatch(detached,/class="res-delete" disabled/);
  assert.match(show("Networks",{references:null}),/class="res-delete" disabled/);
  assert.match(show("Images",{references:data.references.map(s=>({...s,state:"exited"}))}),/>Start<\/button>/);
});

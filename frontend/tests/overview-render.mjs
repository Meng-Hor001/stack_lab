import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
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
  const version = JSON.parse(readFileSync(root + "package.json","utf8")).version;
  assert.ok(nav.includes("v" + version));
  assert.ok(app.split('id="about-stacklab"')[1].includes("v" + version));
  assert.match(nav, /aria-label="Workspace and runtimes"/);
  assert.match(nav, /Development/);
  assert.match(nav, /aria-label="Collapse sidebar"/);
  assert.match(nav, /Containers/);
  assert.match(nav, /Compose/);
  assert.match(nav, /Find containers/);
  assert.doesNotMatch(nav, /Engine Center/);
  assert.doesNotMatch(app, /Overview/);
  assert.doesNotMatch(app, /<header/);
  assert.match(app, /aria-label="StackLab menu"/);
  assert.match(nav, /aria-current="page"[^>]*title="Containers"/);
  for (const page of ["Images", "Networks", "Volumes", "API client"]) {
    assert.ok(nav.includes(page + " · Preview"));
  }
  const { Sidebar, NavigationContext } = await vite.ssrLoadModule("/src/components/Sidebar.tsx");
  const collapsedNav = renderToStaticMarkup(h(NavigationContext.Provider, {value:{collapsed:true,counts:{}}},
    h(Sidebar, {page:"API client"})));
  assert.match(collapsedNav, /data-collapsed="true"/);
  assert.match(collapsedNav, /aria-label="Expand sidebar"/);
  assert.match(collapsedNav, /aria-label="API client" aria-current="page"/);
  assert.doesNotMatch(nav + collapsedNav, /SSH/);
  assert.doesNotMatch(nav, /Settings|Kiri/);
  const { ResourceView } = await vite.ssrLoadModule("/src/screens/ResourceView.tsx");
  const { ApiClient } = await vite.ssrLoadModule("/src/screens/ApiClient.tsx");
  const { RequestLogs } = await vite.ssrLoadModule("/src/components/RequestLogs.tsx");
  const evidence={link:{container:rows[0].id},name:"orders-service",start:1700000000000,end:1700000000123};
  const pane=renderToStaticMarkup(h(RequestLogs,{evidence},h("section",null,"404 response")));
  for (const title of ["404 response","Resize response and logs","Approximate","Log time margin","Search logs","orders-service","UTC"])
    assert.ok(pane.includes(title),title);
  assert.equal(renderToStaticMarkup(h(RequestLogs,null,"manual")),"manual");
  const header = { server, busy:false, sources:[] };
  for (const screen of [h(ApiClient, {header, rows, selected:""}), h(ResourceView, {page:"Images", header})]) {
    const html = renderToStaticMarkup(h(WorkspaceContext.Provider, {value:{current,data}}, screen));
    if (screen.type === ResourceView) assert.match(html, /<main[^>]*>.*No connected runtimes/s);
    else assert.match(html, /<main[^>]*>.*Collections/s);
    if (screen.type === ApiClient) {
      assert.match(html, /role="combobox" aria-label="HTTP method"/);
      for (const label of ["New collection","New environment","Import collection","Save request","New request","Close request 1","Request URL","Stack vertically","parameter name 1","Request history"]) {
        assert.ok(html.includes('aria-label="' + label + '"'), label);
      }
      assert.match(html, /No response yet/);
      assert.match(html, /<aside class="api-library".*Collections.*Environments.*<\/aside>.*class="api-workarea"/s);
    }
  }
  const resource = (groups,failed=[]) => renderToStaticMarkup(h(WorkspaceContext.Provider,{value:{current,data}},
    h(ResourceView,{page:"Networks",header,inventory:{groups,failed}}))).split("<main")[1];
  const group = {runtime:"Local", data:{networks:[], references:[]}};
  assert.match(resource([group]), /class="res-empty".*resource-art/s);
  assert.match(resource([],["Local"]), /Inventory unavailable/);
  const populated = resource([{...group,data:{...group.data,networks:[{name:"qa-net",id:"abc",driver:"bridge",scope:"local",pools:[]}]}}]);
  assert.match(populated, /qa-net/);
  assert.doesNotMatch(populated, /class="res-empty"/);
  const { EmptyRuntime } = await vite.ssrLoadModule("/src/components/EmptyRuntime.tsx");
  const diagnostics = renderToStaticMarkup(h(EmptyRuntime, {sources:[
    {engine:"native", label:"StackLab Engine", images:["postgres:18.4"], network_names:[]},
    {engine:"local", label:"Local Docker", images:[], images_unavailable:true, network_names:null},
  ]}));
  for (const text of ["postgres:18.4","0 networks","Network list unavailable","Image list unavailable","docker compose ps -a"]) {
    assert.ok(diagnostics.includes(text), text);
  }
  const { Containers } = await vite.ssrLoadModule("/src/screens/Containers.tsx");
  const { rowKey } = await vite.ssrLoadModule("/src/domain/runtimes.ts");
  const list = (id, overrides = {}) => renderToStaticMarkup(h(WorkspaceContext.Provider, {value:{current,data}},
    h(Containers, {page:"Containers", openPort:()=>{}, state:{...header, failures:[], rows, id, q:"", status:"", ...overrides}})));
  assert.doesNotMatch(list(""), /Container health|Container details/);
  const all = list("");
  for (const title of ["Compact rows","Sort by Name","Sort by Status","Sort by Image","Container status"]) {
    assert.ok(all.includes('aria-label="' + title + '"'), title);
  }
  assert.doesNotMatch(all, /class="selection-bar"/);
  const filtered = list("", {status:"exited"});
  assert.match(filtered, /aria-pressed="true" title="Stopped">Stopped <small>2/);
  assert.match(filtered, /orders-worker/);
  assert.doesNotMatch(filtered, /stacklab-qa-api/);
  assert.match(list("",{q:"nothing-matches-this-name"}), /No matching containers.*Clear filters/s);
  assert.match(list("",{rows:[]}), /No containers yet.*Browse images/s);
  assert.match(list("",{rows:[],sources:[{images:["redis:latest"]}]}), /No containers yet.*Create container/s);
  assert.match(list("",{rows:[],server:""}), /No runtime connected.*Open Engine Center/s);
  assert.match(all, /Running only/);
  assert.match(list(""), /aria-label="Container tools".*?Terminal<\/button>/s);
  assert.doesNotMatch(list(""), />Logs<\/button>/);
  assert.match(list(""), /type="checkbox" class="sl-check"/);
  assert.match(list(""), /role="combobox" aria-label="Status" aria-expanded="false"[^>]*>.*?All statuses/s);
  assert.doesNotMatch(list(""), /<select(?![^>]*hidden)/);
  const { ContainerTable } = await vite.ssrLoadModule("/src/components/ContainerTable.tsx");
  const grouped = renderToStaticMarkup(h(ContainerTable, {
    visible: ["native","local","native"].map((engine, i) => ({
      ...rows[0], name:"service-" + i, id:String(i), state:i === 1 ? "exited" : "running",
      runtime:{engine,server:engine,label:engine}, compose_project:"same-project"
    })), action: () => {}, check: () => {}, batch: () => {}, reload: () => {}, busy:false
  }));
  assert.equal(grouped.match(/class="row-check"/g)?.length, 6);
  assert.equal(grouped.match(/class="sl-check"/g)?.length, 6);
  assert.equal(grouped.match(/aria-expanded="true"/g)?.length, 2);
  for (const label of ["Select project same-project","Stop running containers in same-project","Delete stopped containers in same-project","Refresh same-project"]) {
    assert.equal(grouped.split('aria-label="'+label+'"').length - 1,2);
  }
  assert.match(grouped, /2 of 2 running/);
  assert.match(grouped, /text-lg font-semibold" title="same-project"/);
  assert.match(grouped, /0 of 1 running/);
  assert.doesNotMatch(grouped, /Open terminal|row-terminal/);
  assert.match(grouped, /aria-label="Stop service-0"/);
  assert.match(grouped, /aria-label="Start service-1"/);
  assert.match(grouped, /aria-label="Remove service-0" disabled/);
  const projectsOnly = renderToStaticMarkup(h(WorkspaceContext.Provider, {value:{current,data}},
    h(Containers, { page:"Containers", compose:true, state:{...header,failures:[],id:"",q:"",status:"",
      rows:[{...rows[0],compose_project:"kafka",name:"kafka-worker"},{...rows[1],compose_project:null,name:"standalone-test"}]}})));
  assert.match(projectsOnly,/Compose projects/);
  assert.match(projectsOnly,/kafka-worker/);
  assert.doesNotMatch(projectsOnly,/standalone-test/);
  const selected = list(rowKey(rows[0]));
  const paused = list(rowKey(rows[0]),{rows:[{...rows[0],state:"paused"}],menu:true});
  assert.match(paused, /aria-label="Resume stacklab-qa-api"(?![^>]*disabled)/);
  assert.doesNotMatch(paused, /aria-label="Start stacklab-qa-api"/);
  assert.match(paused, /aria-label="Remove stacklab-qa-api"[^>]*disabled/);
  assert.match(paused,/>Resume<\/button>/);
  assert.doesNotMatch(paused,/>Pause<\/button>|>Restart<\/button>|>Start<\/button>/);
  assert.match(list(rowKey(rows[0]),{modal:"rename"}),/name="newName"[^>]*value="stacklab-qa-api"/);
  const { ContainerDialog } = await vite.ssrLoadModule("/src/components/ContainerDialog.tsx");
  const recreate = renderToStaticMarkup(h(ContainerDialog,{
    modal:"create",rows,sources:[{engine:"local",label:"Docker"}],
    copyFrom:{...rows[0],limits:{restart:"on-failure:7"}},
    settings:{probe:{command:"true",retries:2},environment:["MODE=test"]},
  }));
  assert.match(recreate,/name="retries"[^>]*value="7"/);
  assert.match(recreate,/name="healthRetries"[^>]*value="2"/);
  assert.match(recreate,/name="host"[^>]*value="18080"/);
  assert.match(recreate,/MODE=test/);
  assert.match(recreate,/stacklab-qa-api-copy/);
  const native={engine:"native",label:"StackLab Engine",connection:{affinity_unavailable:true}};
  const pinned={...rows[0],runtime:native,limits:{cpu:500,affinity:"2-3"}};
  const dialogFor = modal => renderToStaticMarkup(h(ContainerDialog,{
    modal,rows:[pinned],sources:[native],row:pinned,
    copyFrom:modal==="create" ? pinned : undefined,
  }));
  const limited=dialogFor("configure");
  assert.match(limited,/<input(?=[^>]*name="affinity")(?=[^>]*disabled)[^>]*value="2-3"/);
  assert.match(limited,/Existing affinity stays unchanged/);
  assert.doesNotMatch(limited,/<input(?=[^>]*name="cpu")[^>]*disabled/);
  const copied=dialogFor("create");
  assert.match(copied,/<input(?=[^>]*type="checkbox")[^>]*required/);
  assert.match(copied,/Create without the original CPU affinity/);
  assert.doesNotMatch(recreate,/<input(?=[^>]*name="affinity")[^>]*disabled/);

  assert.match(selected, /class="terminal-bar".*?Terminal<\/button>/s);
  assert.doesNotMatch(selected, /Recent logs|Filter log lines|>Logs<\/button>/);
  for (const text of ["Select all containers matching filters", "Delete selected", "Terminal", "Files", "View logs"]) {
    assert.ok(selected.includes(text),text);
  }
  assert.match(selected, /aria-label="Select stacklab-qa-api"/);
  assert.doesNotMatch(selected, /Container health|Check health|>Health check<|Request URL/);
  assert.doesNotMatch(selected, /Ctrl\+Enter|Show response|>Response<|Auto · 5s/);
  assert.match(selected, /Container details/);
  assert.match(selected, /Copy image name/);
  assert.match(selected, /Published ports.*18080.*8000/s);
  assert.match(selected,/Open port 18080 in API client/);
  assert.match(list("",{sources:[{engine:"local",label:"Docker"},{engine:"rootless",label:"Rootless"}]}),/Filter by runtime/);
  const multi = {...rows[0],ports:[...rows[0].ports,
    {host:"19090",target:"9090\/tcp",ip:"0.0.0.0"},{host:"18081",target:"8081\/udp",ip:"127.0.0.1"}]};
  const ports = list(rowKey(multi),{rows:[multi]});
  assert.match(ports,/Open port 19090 in API client/);
  assert.doesNotMatch(ports,/Open port 18081 in API client/);
  assert.doesNotMatch(list(rowKey(multi),{rows:[{...multi,state:"exited"}]}),/Open port/);
  const opened = renderToStaticMarkup(h(WorkspaceContext.Provider,{value:{current,data}},
    h(ApiClient,{header,rows:[multi],selected:rowKey(multi),initialPort:"19090"})));
  assert.ok(opened.includes("http://127.0.0.1:19090/health"));
  assert.match(opened,/Import Postman environment/);
  assert.match(opened,/No response yet/);
  assert.match(selected, /Close container details/);
  assert.match(app, /About StackLab/);
  assert.doesNotMatch(app, /class="stack-brand"/);
  const { SystemGrid } = await vite.ssrLoadModule("/src/components/About.tsx");
  const system = renderToStaticMarkup(h(SystemGrid, {info:{memory:16567000000,uptime:31620}}));
  assert.match(system, /15.4 GiB/);
  assert.match(system, /8h 47m/);
  assert.equal(system.match(/<dt>/g).length,10);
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
  for (const label of ["Docker resources", "0 containers", "Network activity", "View Docker networks", "API client activity", "Open API Client"]) {
    assert.ok(empty.includes(label), label);
  }
  assert.doesNotMatch(empty, /SSH/);
  assert.doesNotMatch(empty, /Recently created/);
  assert.match(show({ header: {server, busy:false, failures:["Private Docker"]} }), /Unavailable · Private Docker/);
  assert.match(show({ rows: [{ ...rows[0], health: "unhealthy" }] }), /Unhealthy/);
  const icons = [...normal.matchAll(/src="(\/icons\/[^"]+)"/g)];
  assert.ok(icons.length > 0);
  for (const [, path] of icons) assert.ok(statSync(root + "public" + path).size > 0, path);
});

test("API response preserves JSON tokens and skips incomplete or binary previews", async t => {
  const vite = await createServer({
    root:fileURLToPath(new URL("../",import.meta.url)), configFile:false, esbuild:{jsx:"automatic"},
    server:{middlewareMode:true,ws:false,hmr:false,watch:null}, optimizeDeps:{noDiscovery:true},
  });
  t.after(() => vite.close());
  const { HttpResponse } = await vite.ssrLoadModule("/src/components/HttpResponse.tsx");
  const render = overrides => renderToStaticMarkup(h(HttpResponse, {result:{
    url:"http://localhost", status:200, ms:8, bytes:50, headers:[], truncated:false, binary:false,
    body:'{"id":9007199254740993,"id":1,"data":[true,{},["a,b:c"]]}', ...overrides,
  }, pending:false, error:""}));
  const html = render({});
  const sample = '{"data":["value",-1.5e+2,true,false,null]}';
  const colored = render({body:sample});
  for (const kind of ["key","string","number","boolean","null","separator","bracket"])
    assert.ok(colored.includes('class="json-' + kind + '"'),kind);
  assert.match(html,/9007199254740993/);
  assert.equal(html.match(/&quot;id&quot;/g).length, 2);
  assert.match(html,/a,b:c/);
  assert.match(html,/Copy response/);
  assert.doesNotMatch(render({truncated:true}), /api-line/);
  assert.doesNotMatch(render({binary:true}), /Copy response|9007199254740993/);
  assert.match(render({body:"<img>"}), /&lt;img&gt;/);
});

test("JSON editor renders tools, escaped tokens and a large payload fallback", async t => {
  const vite = await createServer({
    root:fileURLToPath(new URL("../",import.meta.url)), configFile:false, esbuild:{jsx:"automatic"},
    server:{middlewareMode:true,ws:false,hmr:false,watch:null}, optimizeDeps:{noDiscovery:true},
  });
  t.after(() => vite.close());
  const { JsonEditor } = await vite.ssrLoadModule("/src/components/JsonEditor.tsx");
  const render = value => renderToStaticMarkup(h(JsonEditor,{value,change:()=>{}}));
  const html = render('{"name":"<img>"}');
  for (const label of ["Format","Minify","Import JSON file","Valid JSON","&lt;img&gt;","json-key"])
    assert.ok(html.includes(label),label);
  const sample = '{"data":["value",-1.5e+2,true,false,null]}';
  const colored = render(sample);
  for (const kind of ["key","string","number","boolean","null","separator","bracket"])
    assert.ok(colored.includes('class="json-' + kind + '"'),kind);
  assert.match(render("{"),/Invalid JSON/);
  assert.match(render(JSON.stringify("a".repeat(64001))),/data-rich="false"/);
});

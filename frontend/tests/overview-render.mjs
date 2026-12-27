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
  assert.ok(app.split('id="about-stacklab"')[1].includes("Version " + version));
  assert.match(nav, /aria-label="Main navigation"/);
  assert.match(app, /aria-label="Collapse sidebar"/);
  assert.match(nav, /Containers/);
  assert.match(nav, /title="Containers" aria-current="page"/);
  assert.equal(nav.match(/aria-current="page"/g).length, 1);
  for (const page of ["Overview", "Images", "Networks", "Volumes", "API client", "Engine Center", "Settings", "About StackLab"])
    assert.ok(nav.includes('aria-label="' + page + '"'), page);
  const { Sidebar, NavigationContext } = await vite.ssrLoadModule("/src/components/Sidebar.tsx");
  const collapsedNav = renderToStaticMarkup(h(NavigationContext.Provider, {value:{collapsed:true,counts:{}}},
    h(Sidebar, {page:"API client"})));
  assert.match(collapsedNav, /data-collapsed="true"/);
  assert.match(collapsedNav, /aria-label="Expand sidebar"/);
  assert.match(nav, /<button class="side-link" aria-label="API client" title="API client">/);
  assert.match(collapsedNav, /aria-label="API client" title="API client" aria-current="page"/);
  const { SshProfile } = await vite.ssrLoadModule("/src/screens/SshProfile.tsx");
  window.localStorage = {getItem:key => key === "stacklab.ssh.v1.dev" ? JSON.stringify([
    {id:"db",name:"Test host",group:"QA",host:"qa-server.example.org",user:"dev",port:"",folder:"/srv/my project"}
  ]) : null};
  const profile = renderToStaticMarkup(h(SshProfile, {workspace:"Development", workspaceId:"dev"}));
  assert.match(profile, /dev@qa-server.example.org/);
  assert.match(profile, /QA/);
  const other = renderToStaticMarkup(h(SshProfile, {workspace:"Development", workspaceId:"other"}));
  assert.doesNotMatch(other, /qa-server.example.org/);
  delete window.localStorage;
  assert.match(profile, /Hosts/);
  assert.match(profile, /Remote project/);
  assert.match(profile, /Keychain/);
  assert.match(profile, /OpenSSH defaults/);
  const { Keychain } = await vite.ssrLoadModule("/src/components/Keychain.tsx");
  const keys = renderToStaticMarkup(h(Keychain, {active:true,identities:[]}));
  for (const label of ["Generate key","Import key","Identities","Known hosts"]) assert.ok(keys.includes(label));
  assert.match(profile, /disabled="">Connect SSH/);
  assert.doesNotMatch(nav + collapsedNav, /SSH|Remote Docker/);
  assert.doesNotMatch(profile, /Remote Docker|List containers/);
  const {ContainerArchive}=await vite.ssrLoadModule("/src/components/ContainerArchive.tsx");
  const runtime={engine:"local",label:"Local Docker",server:"daemon",connection:{generation:"session"}};
  const archive=renderToStaticMarkup(h(ContainerArchive,{state:{sources:[runtime]},backup:{name:"orders",id:"a".repeat(64),runtime}}));
  assert.match(archive,/Back up orders/);
  assert.match(archive,/unencrypted/);
  assert.match(archive,/Volumes, bind mounts/);
  assert.doesNotMatch(nav, /Kiri/);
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
      for (const label of ["Add to collections","Active environment","Save request","New request","Close request 1","Request URL","parameter name 1","Open request history"]) {
        assert.ok(html.includes('aria-label="' + label + '"'), label);
      }
      for (const text of ["New collection","New API project","New environment","Import collection","Import OpenAPI","Stack vertically","OAuth 2.0","Paste cURL","GraphQL","Checks"])
        assert.ok(html.includes(">" + text + "<"), text);
      assert.match(html, /Send a request to see the response/);
      assert.match(html, /<aside class="api-library".*Collections.*Found in containers.*History.*<\/aside>.*class="api-workarea"/s);
    }
  }
  const resource = (groups,failed=[]) => renderToStaticMarkup(h(WorkspaceContext.Provider,{value:{current,data}},
    h(ResourceView,{page:"Networks",header,inventory:{groups,failed}}))).split("<main")[1];
  const group = {runtime:"Local", data:{networks:[], references:[]}};
  assert.match(resource([group]), /class="page-state"/);
  assert.match(resource([],["Local"]), /Inventory unavailable/);
  const populated = resource([{...group,data:{...group.data,networks:[{name:"qa-net",id:"abc",driver:"bridge",scope:"local",pools:[]}]}}]);
  assert.match(populated, /qa-net/);
  assert.doesNotMatch(populated, /class="page-state"/);
  const { Containers } = await vite.ssrLoadModule("/src/screens/Containers.tsx");
  const { rowKey } = await vite.ssrLoadModule("/src/domain/runtimes.ts");
  const list = (id, overrides = {}) => renderToStaticMarkup(h(WorkspaceContext.Provider, {value:{current,data}},
    h(Containers, {page:"Containers", openPort:()=>{}, state:{...header, failures:[], rows, id, q:"", status:"", ...overrides}})));
  assert.doesNotMatch(list(""), /Container health|Container details/);
  const all = list("");
  for (const title of ["Sort by Name","Sort by Status","Container status"]) {
    assert.ok(all.includes('aria-label="' + title + '"'), title);
  }
  assert.doesNotMatch(all, /class="selection-bar"/);
  const filtered = list("", {status:"exited"});
  assert.match(filtered, /aria-pressed="true" title="Stopped">Stopped 2</);
  assert.match(filtered, /orders-worker/);
  assert.doesNotMatch(filtered, /stacklab-qa-api/);
  assert.match(list("",{q:"nothing-matches-this-name"}), /No results for this filter.*Clear filter/s);
  assert.match(list("",{rows:[]}), /No containers yet/);
  assert.match(list("",{rows:[],sources:[{images:["redis:latest"]}]}), /No containers yet.*Try Website.*Create container/s);
  assert.match(list("",{rows:[],server:""}), /No engine connected.*Open Engine Center/s);
  assert.match(all, /Running only/);
  assert.match(list(""), /aria-label="Container tools".*?Terminal<\/button>/s);
  assert.doesNotMatch(list(""), />Logs<\/button>/);
  assert.match(list(""), /type="checkbox" class="sl-check"/);
  assert.match(all, />All 6<\/button>.*Running 4.*Stopped 2/s);
  assert.doesNotMatch(all, />Paused/);
  assert.match(all, /Paste docker run/);
  assert.doesNotMatch(list(""), /<select(?![^>]*hidden)/);
  const { ComposeProject, ServicePreview } = await vite.ssrLoadModule("/src/components/ComposeProject.tsx");
  for(const engine of ["native","podman","local"]){
    const renderCompose=generation=>renderToStaticMarkup(h(ComposeProject,{state:{sources:[{engine,connection:{generation}}]}}));
    assert.doesNotMatch(renderCompose("connected"),/disabled=""/);
    assert.match(renderCompose(""),/disabled=""/);
  }
  const preview=renderToStaticMarkup(h(ServicePreview,{disabled:false,logs:()=>{},preview:{
    name:"shop",conflict:"Port 8080 is busy",services:[{name:"api",image:"orders:1",ports:["127.0.0.1:8080 → 80/tcp"],
      mounts:["orders_data [restored] → /srv (rw)"],dependencies:["db"],networks:["backend"],
      instances:[{id:"id",name:"shop-api-1",state:"running"}]}]}}));
  for(const text of ["Port 8080 is busy","orders:1","Depends on","db","backend","orders_data [restored]","shop-api-1","Logs"])
    assert.ok(preview.includes(text),text);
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
  const { closeProject } = await vite.ssrLoadModule("/src/state/preferences.ts");
  const kept = new Map(), before = globalThis.window;
  globalThis.window = Object.assign(new EventTarget(), { localStorage:{ getItem:k => kept.get(k) ?? null, setItem:(k,v) => { kept.set(k,v); } } });
  try {
    const table = () => renderToStaticMarkup(h(ContainerTable, { visible:["native","local"].map((engine, i) => ({ ...rows[0], name:"kept-" + i, id:String(i),
      runtime:{engine,server:engine,label:engine}, compose_project:"shop" })), busy:false, select:() => {} }));
    const project = JSON.stringify(["project","native","native","shop"]);
    closeProject(project, true);
    assert.doesNotMatch(table(), /kept-0/, "a closed project stays closed in a new window");
    assert.match(table(), /kept-1/, "the same project on another engine stays open");
    closeProject(project, false);
    assert.match(table(), /kept-0/);
    kept.set("stacklab.closedProjects", "{broken");
    assert.match(table(), /kept-0/);
  } finally { globalThis.window = before; }
  assert.match(grouped, /2 of 2 running/);
  assert.match(grouped, /<strong title="same-project"/);
  assert.match(grouped, /0 of 1 running/);
  assert.doesNotMatch(grouped, /Open terminal|row-terminal/);
  assert.match(grouped, /aria-label="Stop service-0"/);
  assert.match(grouped, /aria-label="Start service-1"/);
  assert.match(grouped, /aria-label="More actions for service-0"/);
  const projectsOnly = renderToStaticMarkup(h(WorkspaceContext.Provider, {value:{current,data}},
    h(Containers, { page:"Containers", state:{...header,failures:[],id:"",q:"",status:"compose",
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
  assert.doesNotMatch(selected, /Filter log lines/);
  for (const text of ["Select all containers matching filters", "Delete selected", "Terminal", "Files", "Logs", "Stats", "Open logs"]) {
    assert.ok(selected.includes(text),text);
  }
  assert.match(selected, /aria-label="Select stacklab-qa-api"/);
  assert.doesNotMatch(selected, /Container health|Check health|>Health check<|Request URL/);
  assert.doesNotMatch(selected, /Ctrl\+Enter|Show response|>Response<|Auto · 5s/);
  assert.match(selected, /Container details/);
  assert.match(selected, /Copy image name/);
  assert.match(selected, /Published ports.*18080.*8000/s);
  assert.match(selected,/Test in API client/);
  assert.doesNotMatch(selected,/Open in API client/);
  assert.match(list("",{sources:[{engine:"local",label:"Docker"},{engine:"rootless",label:"Rootless"}]}),/Filter by runtime/);
  const multi = {...rows[0],ports:[...rows[0].ports,
    {host:"19090",target:"9090\/tcp",ip:"0.0.0.0"},{host:"18081",target:"8081\/udp",ip:"127.0.0.1"}]};
  const ports = list(rowKey(multi),{rows:[multi]});
  assert.match(ports,/Test port 19090/);
  assert.doesNotMatch(ports,/Test port 18081/);
  assert.doesNotMatch(list(rowKey(multi),{rows:[{...multi,state:"exited"}]}),/Open port/);
  const opened = renderToStaticMarkup(h(WorkspaceContext.Provider,{value:{current,data}},
    h(ApiClient,{header,rows:[multi],selected:rowKey(multi),initialPort:"19090"})));
  assert.ok(opened.includes("http://127.0.0.1:19090/health"));
  assert.match(opened,/Import Postman environment/);
  assert.match(opened,/Send a request to see the response/);
  assert.match(selected, /Close container details/);
  assert.match(app, /About StackLab/);
  assert.doesNotMatch(app, /class="stack-brand"/);
  const { SystemGrid } = await vite.ssrLoadModule("/src/components/About.tsx");
  const system = renderToStaticMarkup(h(SystemGrid, {info:{memory:16567000000,uptime:31620}}));
  assert.match(system, /15.4 GiB/);
  assert.match(system, /8h 47m/);
  assert.equal(system.match(/<dt>/g).length,10);
  const { EnginePicker } = await vite.ssrLoadModule("/src/screens/EnginePicker.tsx");
  assert.match(renderToStaticMarkup(h(EnginePicker)), /Connect an engine.*StackLab Engine.*Local Docker/s);
  const { WelcomePage } = await vite.ssrLoadModule("/src/screens/Welcome.tsx");
  assert.match(renderToStaticMarkup(h(WelcomePage)), /Welcome to StackLab.*Set up StackLab.*Explore demo.*Connect your engine.*What setup does/s);
  const installing = renderToStaticMarkup(h(WelcomePage,{reached:["check","install"]}));
  assert.match(installing, /aria-valuenow="50".*Installing required components.*Done.*In progress.*Waiting/s);
  assert.doesNotMatch(installing, /Explore demo/);
  assert.match(renderToStaticMarkup(h(WelcomePage,{reached:["check","start"]})), /Done.*Skipped.*In progress/s);
  assert.match(renderToStaticMarkup(h(WelcomePage,{error:"Password rejected"})), /Setup did not finish.*Password rejected.*Set up StackLab/s);
  assert.doesNotMatch(app, /Preview only/);

  const normal = show();
  for (const label of ["All containers", "Running", "CPU", "Memory", "Disk", "Host network", "Recently created", "stacklab-qa-api"]) {
    assert.ok(normal.includes(label), label);
  }
  assert.match(show({ rows: [] }), /This engine has no containers/);
  assert.match(show({ header: { server, busy: true } }), /Refreshing overview/);
  assert.match(show({ header: { server: "", busy: false } }), /Stale snapshot/);
  const empty = show({ rows: [] });
  for (const label of ["Docker resources", "Network activity", "View Docker networks", "Last request"]) {
    assert.ok(empty.includes(label), label);
  }
  assert.doesNotMatch(empty, /SSH/);
  assert.doesNotMatch(empty, /Recently created/);
  assert.match(show({ header: {server, busy:false, failures:["Private Docker"]} }), /Unavailable: Private Docker/);
  assert.match(show({ rows: [{ ...rows[0], health: "unhealthy" }] }), /1 unhealthy/);
  const icons = [...opened.matchAll(/src="(\/icons\/[^"]+)"/g)];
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

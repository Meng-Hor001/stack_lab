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
  assert.match(nav, /Containers/);
  assert.match(nav, /Compose/);
  assert.match(nav, /Find containers/);
  assert.doesNotMatch(nav, /Engine Center/);
  assert.doesNotMatch(app, /Overview/);
  assert.doesNotMatch(app, /<header/);
  assert.match(app, /aria-label="StackLab menu"/);
  assert.match(nav, /aria-current="page"[^>]*title="Containers"/);
  for (const page of ["Images", "Networks", "Volumes", "API client", "SSH"]) {
    assert.ok(nav.includes(page + " · Preview"));
  }
  const { Sidebar } = await vite.ssrLoadModule("/src/components/Sidebar.tsx");
  const { SshProfile } = await vite.ssrLoadModule("/src/screens/SshProfile.tsx");
  const profile = renderToStaticMarkup(h(SshProfile, {workspace:"Development"}));
  assert.match(profile, /Development workspace/);
  assert.match(profile, /type="reset">Reset draft/);
  assert.match(profile, /disabled="">Connect SSH/);
  const sshNav = renderToStaticMarkup(h(Sidebar, {page: "SSH"}));
  assert.match(sshNav, /aria-current="page"[^>]*title="SSH · Preview"/);
  assert.ok(statSync(root + "public/icons/ssh.svg").size);
  assert.doesNotMatch(nav, /Settings|Kiri/);
  const { ResourceView } = await vite.ssrLoadModule("/src/screens/ResourceView.tsx");
  const { ApiClient } = await vite.ssrLoadModule("/src/screens/ApiClient.tsx");
  const header = { server, busy:false, sources:[] };
  for (const screen of [h(ApiClient, {header, rows, selected:""}), h(ResourceView, {page:"Images", header})]) {
    const html = renderToStaticMarkup(h(WorkspaceContext.Provider, {value:{current,data}}, screen));
    if (screen.type === ResourceView) assert.match(html, /<main[^>]*>.*No connected runtimes/s);
    else assert.match(html, /<main[^>]*>.*Preview/s);
    if (screen.type === ApiClient) assert.match(html, /role="combobox" aria-label="HTTP method"/);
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
    h(Containers, {page:"Containers", state:{...header, failures:[], rows, id, q:"", status:"", ...overrides}})));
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

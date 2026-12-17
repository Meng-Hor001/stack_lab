import { useEffect, useState } from "react";
import type { HostMetrics } from "../domain/overview";
import { Status } from "../components/Status";
import "./Overview.css";
import { demo, desktop, type Container } from "../inventory";
import { useWorkspaces } from "../state/Workspaces";
import { useOverview, useResourceSummary } from "../state/useOverview";
import { bridgeInfo, capacity, rate, type Activity } from "../domain/overview";
import { rowKey } from "../domain/runtimes";
import { Header } from "../components/Header";
import { Sidebar } from "../components/Sidebar";
import type { Page, ResourcePage } from "../domain/resources";

type Props = {
  snapshotServer: string;
  rows: Container[];
  time: string;
  error: string;
  header: React.ComponentProps<typeof Header>;
  navigate: (page: Page) => void;
  inspect: (id: string) => void;
  containers: (status: string) => void;
  latest?: Activity | null;
};


const resources: [ResourcePage, string][] = [
  ["Networks", "Docker networks"], ["Images", "Local engine images"], ["Volumes", "Named volumes"],
];

export function Overview(props: Props) {
  const { snapshotServer, rows, time, error, header, navigate, containers, latest } = props;
  const { current } = useWorkspaces();
  const { metrics, sampled } = useOverview();
  const { data, issue } = useResourceSummary(header.sources) ?? {};
  const name = current?.name ?? "Development";
  const label = demo ? "Demo" : header.sources?.map(s => s.label).join(" + ") || "Local runtimes";
  const stale = !header.server && !!snapshotServer;
  const running = rows.filter(r => r.state === "running").length;
  const stopped = rows.filter(r => r.state === "exited").length;
  const other = rows.length - running - stopped;
  const total = rows.length + (rows.length === 1 ? " container" : " containers");
  const sizes = (["networks", "images", "volumes"] as const).map(key =>
    data?.reduce((sum, group) => sum + group[key].length, 0));
  const unhealthy = rows.filter(row => row.health === "unhealthy").length;
  const test = latest && latest.workspace === current?.id && latest.server === header.server ? latest : null;
  const connection = header.server ? (demo ? "Demo · Sample data" : "Connected") : stale ? "Disconnected · Stale snapshot" : "Disconnected";
  function go(page: Page) {
    navigate(page);
  }
  return <>
    <Header {...header} />
    <Sidebar page="Overview" navigate={go} />
    <main className="dashboard" aria-busy={header.busy}>
      <div className="dash-body">
        <div className="dash-line">
          <div className="min-w-0">
            <h1>Overview</h1>
            <div className="mt-2 truncate text-soft">{name} workspace　/　{label}</div>
          </div>
          <button className="primary shrink-0" onClick={() => go("SSH")}><img src="/icons/ssh.svg" alt=""/>Open SSH</button>
        </div>
        {!!header.failures?.length && <button className="plain text-soft" onClick={() => go("Engine Center")}>Unavailable · {header.failures.join(", ")}</button>}
        {error && <p role="alert">{error} Use Refresh to retry.</p>}
        {issue && <p role="alert">Resource inventory unavailable. {issue}</p>}
        <div className="dash-line flex-wrap">
          <span className="flex-wrap"><img src="/icons/server.svg" alt=""/>Local workstation
            <small className={header.server ? "text-mint" : "text-danger"}>●　{connection}</small>
          </span>
          <small>{sampled ? "Host sample " + sampled : time ? "Snapshot " + time : header.busy ? "First scan" : "No snapshot"}</small>
        </div>
        <div className="dash-metrics">
          <Gauge title="CPU" percent={metrics?.cpu} color="var(--color-mint)" note={metrics?.cores ? metrics.cores + " logical cores" : ""}/>
          <Gauge title="RAM" {...capacity(metrics?.memory ?? null)} color="#8bbaff"/>
          <Gauge title="Disk" {...capacity(metrics?.disk ?? null)} color="#bbabff"/>
        </div>
        <div className="dash-grid">
          <section>
            <div className="dash-line"><h2>Docker resources</h2>
              <button className="plain" disabled={!header.server} onClick={() => containers("")}>All containers →</button>
            </div>
            <strong className="mt-4 block text-2xl">{snapshotServer ? total : "Inventory unavailable"}</strong>
            {rows.length ? <>
              <div className="my-4 flex h-2 gap-1 overflow-hidden rounded-full" aria-hidden="true">
                {running > 0 && <div className="bg-mint" style={{flex:running}}/>}
                {stopped > 0 && <div className="bg-muted" style={{flex:stopped}}/>}
                {other > 0 && <div className="bg-[#bbabff]" style={{flex:other}}/>}
              </div>
              <div className="dash-filters">
                <button disabled={!header.server} onClick={() => containers("running")}><i className="bg-mint"/>Running <b>{running}</b></button>
                <button disabled={!header.server} onClick={() => containers("exited")}><i className="bg-muted"/>Stopped <b>{stopped}</b></button>
                {!!other && <span><i className="bg-[#bbabff]"/>Other {other}</span>}
                <button disabled={!header.server} onClick={() => containers("unhealthy")} className={unhealthy ? "text-danger" : ""}>Unhealthy · {unhealthy}</button>
              </div>
            </> : <p>{snapshotServer ? "No containers yet" : "Connect an engine to load inventory"}</p>}
            <div className="dash-resources">
              {resources.map(([page, description], index) => <button key={page} title={description} aria-label={"View " + page} onClick={() => go(page)}>
                <span><img src={"/icons/" + page.toLowerCase() + ".svg"} alt=""/>{page}</span>
                <strong>{sizes[index] ?? "—"}</strong>
              </button>)}
            </div>
          </section>
          <section>
            <div className="dash-line"><h2>Network activity</h2><small>Host network</small></div>
            <Traffic metrics={metrics}/>
            <div className="dash-line border-t border-line pt-3">
              <div className="min-w-0">Docker bridge<small className="block truncate">{issue ? "Inventory unavailable" : data?.map(group => bridgeInfo(group)).join(" · ") || "Waiting for inventory"}</small></div>
              <button className="plain shrink-0" aria-label="View Docker networks" onClick={() => go("Networks")}>Networks →</button>
            </div>
          </section>
        </div>
        <div className={rows.length ? "dash-grid" : "dash-grid grid-empty"}>
          {!!rows.length && <section>
            <div className="dash-line mb-3"><h2>Recently created</h2><small>{time && "Snapshot " + time}</small></div>
            {[...rows].sort((a,b) => Date.parse(b.created) - Date.parse(a.created)).slice(0,6).map(row =>
              <button className="dash-row" key={rowKey(row)} disabled={!header.server} onClick={() => props.inspect(rowKey(row))}>
                <img src="/icons/containers.svg" alt=""/><b className="truncate">{row.name}</b>
                <small className="ml-auto truncate">{row.runtime?.label ?? "Demo"}</small><Status state={row.state}/>
              </button>)}
          </section>}
          <div className="dash-tools">
            <section>
              <h2><img src="/icons/api.svg" alt=""/>API client activity</h2>
              {test ? <p className="truncate">{test.method} {test.target} · {test.status} · {test.ms} ms · {test.bytes} B</p> : <p>No API requests in this workspace yet.</p>}
              <button className="plain" onClick={() => go("API client")}>Open API Client →</button>
            </section>
            <section>
              <h2><img src="/icons/ssh.svg" alt=""/>SSH access <small>Preview</small></h2>
              <p>Create a host draft. Remote connections are unavailable.</p>
              <button className="plain" onClick={() => go("SSH")}>Connect over SSH →</button>
            </section>
          </div>
        </div>
        {header.busy && <div role="status" className="fixed right-7 bottom-7 rounded-xl border border-edge bg-raised p-4 shadow-lg">Refreshing overview…</div>}
      </div>
    </main>
  </>;
}

function Gauge({title, percent, color, note, value}: {title:string; percent?:number|null; color:string; note?:string; value?:string}) {
  return <section className="dash-line">
    <div><h2>{title}</h2>
      <strong>{percent == null ? "—" : Math.round(percent) + "%"}</strong>
      <small>{percent == null ? (desktop ? "Awaiting sample" : "Unavailable") : note || value}</small>
    </div>
    <svg viewBox="0 0 80 80" fill="none" strokeWidth="7" aria-hidden="true" style={{color}}>
      <circle cx="40" cy="40" r="34" stroke="var(--color-line)"/>
      {percent != null && percent > 0 && <circle cx="40" cy="40" r="34" stroke="currentColor" strokeLinecap="round" transform="rotate(-90 40 40)" pathLength="100" strokeDasharray={Math.min(percent,100) + " 100"}/>}
      <g stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
        {title === "CPU" ? <path d="M30 30h20v20H30z M36 36h8v8h-8z M35 26v4m10-4v4m-10 20v4m10-4v4M26 35h4m-4 10h4m20-10h4m-4 10h4"/> :
          title === "RAM" ? <path d="M25 32h30v14H25z M30 37v4m7-4v4m7-4v4m6-4v4M30 46v4m7-4v4m7-4v4m6-4v4"/> :
          <path d="M26 42l5-12h18l5 12v8H26z M26 42h28m-6 4h1m-6 0h1"/>}
      </g>
    </svg>
  </section>;
}

function Traffic({metrics}: {metrics?: HostMetrics}) {
  const [samples, setSamples] = useState<HostMetrics[]>([]);
  useEffect(() => {
    setSamples(old => metrics && metrics.rx != null && metrics.tx != null ? [...old.slice(-20), metrics] : []);
  }, [metrics]);
  const scale = Math.max(1, metrics?.rx ?? 0, metrics?.tx ?? 0, ...samples.flatMap(s => [s.rx!, s.tx!]));
  return <>
    <div className="my-4 flex gap-8">
      <div><small className="text-mint">↓ Receive</small><strong className="block text-xl">{rate(metrics?.rx)}</strong></div>
      <div><small className="text-[#8bbaff]">↑ Transmit</small><strong className="block text-xl">{rate(metrics?.tx)}</strong></div>
    </div>
    {samples.length > 1 ? <div className="mb-3">
      <svg viewBox="0 0 400 80" preserveAspectRatio="none" className="h-20 w-full" role="img" aria-label="Recent receive and transmit rates, newest at right">
        <path d="M0 4H400M0 40H400M0 76H400" stroke="var(--color-edge)" strokeDasharray="4 4"/>
        {(["rx","tx"] as const).map((key,i) => {
          const points = samples.map((s,j) => [400-(samples.length-1-j)*20,76-72*s[key]!/scale].join(",")).join(" ");
          return <polyline key={key} points={points} fill="none" stroke={i ? "#8bbaff" : "var(--color-mint)"} strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>;
        })}
      </svg>
      <small className="flex justify-between"><span>Scale 0–{rate(scale)}</span>Latest</small>
    </div> : <div className="mb-5 space-y-3">
      {[metrics?.rx,metrics?.tx].map((v,i) => <div key={i} className="h-2 overflow-hidden rounded-full bg-line">
        <div className={i ? "h-full bg-[#8bbaff]" : "h-full bg-mint"} style={{width:100*(v ?? 0)/scale+"%"}}/>
      </div>)}
      <small>{metrics ? "Current sample" : "No network sample"}</small>
    </div>}
  </>;
}

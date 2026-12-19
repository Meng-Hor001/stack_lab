import type { HostMetrics } from "../domain/overview";
import { Icon } from "../components/Icon";
import { PageState, ProgressLine } from "../components/PageState";
import { Status } from "../components/Status";
import "./Overview.css";
import { demo, desktop, type Container } from "../inventory";
import { hostSample, type HostPoint } from "../state/useOverview";
import type { ResourceSnapshot } from "../state/useOverview";
import { bridgeInfo, gib, kib, scaleMax, smoothPath } from "../domain/overview";
import { rowKey } from "../domain/runtimes";
import type { HistoryEntry } from "../domain/requests";
import type { Session } from "../state/session";
import type { Page, ResourcePage } from "../domain/resources";

type Props = {
  snapshotServer: string;
  rows: Container[];
  time: string;
  error: string;
  header: Session;
  navigate: (page: Page) => void;
  inspect: (id: string) => void;
  containers: (status: string) => void;
  latest?: HistoryEntry | null;
  metrics?: HostMetrics;
  history?: HostPoint[];
  inventory?: ResourceSnapshot & { issue?: string };
};

const resources: [ResourcePage, "images" | "volumes" | "networks", React.ComponentProps<typeof Icon>["name"]][] = [
  ["Images", "images", "stacks"], ["Volumes", "volumes", "volume"], ["Networks", "networks", "network"],
];

export function Overview(props: Props) {
  const { snapshotServer, rows, time, error, header, navigate, containers, latest, inventory } = props;
  const metrics = props.metrics ?? (demo ? hostSample.metrics : undefined);
  const history = props.history ?? (demo ? hostSample.history : []);
  const label = header.sources?.map(s => s.label).join(", ") || (header.server || snapshotServer ? "Local Docker" : "No runtime");
  const stale = !header.server && !!snapshotServer;
  const offline = !header.server;
  const running = rows.filter(r => r.state === "running").length;
  const stopped = rows.length - running;
  const unhealthy = rows.filter(row => row.health === "unhealthy").length;
  const groups = inventory?.groups;
  const bridge = inventory?.issue ? "Inventory unavailable" : groups?.length ? groups.map(g => bridgeInfo(g.data)).join(", ") : "Waiting for inventory";
  return <main className="screen overview" aria-busy={header.busy}>
    <div className="page-head">
      <h1>Overview</h1><small title={label}>{label}</small>
      <div className="spacer"/>
      <span className="dot" data-tone={header.server ? "mint" : "amber"}>
        {header.server ? "Connected" : stale ? "Stale snapshot" : header.busy ? "Checking" : "Disconnected"}</span>
      <button className="icon-btn" aria-label="Refresh overview" title="Refresh overview" disabled={header.busy} onClick={header.onRefresh}>
        <Icon name="refresh" size={18}/></button>
    </div>
    <ProgressLine active={header.busy}/>
    {header.busy && <span className="refresh-pill" role="status"><Icon name="refresh" size={14}/>Refreshing overview…</span>}
    <div className="overview-body">
      {error && <div className="page-banner" data-tone="danger" role="alert"><Icon name="info" size={16}/>
        <div><strong>Refresh failed</strong><span>{error}</span></div>
        <button className="btn" onClick={header.onRefresh}>Try again</button></div>}
      {!!header.failures?.length && <button className="overview-note" onClick={() => navigate("Engine Center")}>
        <Icon name="info" size={14}/>Unavailable: {header.failures.join(", ")}</button>}
      <div className="overview-metrics">
        <Metric title="CPU" percent={metrics?.cpu} tone="blue" note={metrics?.cores ? metrics.cores + " logical cores" : ""}/>
        <Metric title="Memory" pair={metrics?.memory} tone="mint"/>
        <Metric title="Disk" pair={metrics?.disk} tone="soft"/>
        <section>
          <h2>Containers</h2>
          <strong>{snapshotServer || header.server ? rows.length : "–"}</strong>
          {rows.length ? <div className="overview-counts">
            <button className="link" disabled={offline} onClick={() => containers("running")}>{running} running</button>
            <button className="link" disabled={offline} onClick={() => containers("exited")}>{stopped} stopped</button>
            {unhealthy > 0 && <button className="link unhealthy" disabled={offline} onClick={() => containers("unhealthy")}>{unhealthy} unhealthy</button>}
          </div> : <small>None yet</small>}
          {!!rows.length && <button className="link open" aria-label="All containers" disabled={offline} onClick={() => containers("")}>Open<Icon name="chevron" size={14}/></button>}
          <div className="pips" aria-hidden="true">{rows.slice(0, 24).map(row => <i key={rowKey(row)} data-running={row.state === "running"}/>)}</div>
        </section>
      </div>
      <section className="overview-network">
        <div>
          <h2>Network activity</h2>
          <small>{history.length > 1 ? "Host network, last 40 s" : "Host network"}</small>
          <Rate name="Receive" tone="mint" value={metrics?.rx}/>
          <Rate name="Transmit" tone="blue" value={metrics?.tx}/>
          <small className="bridge" title={bridge}>{bridge}</small>
          <button className="link" aria-label="View Docker networks" onClick={() => navigate("Networks")}>Networks<Icon name="chevron" size={14}/></button>
        </div>
        <Traffic history={history}/>
      </section>
      <div className="overview-lower">
        {rows.length ? <section>
          <div className="overview-title"><h2>Recently created</h2>{time && <small>Snapshot {time}</small>}</div>
          {[...rows].sort((a,b) => Date.parse(b.created) - Date.parse(a.created)).slice(0,5).map(row =>
            <button className="overview-row" key={rowKey(row)} disabled={offline} onClick={() => props.inspect(rowKey(row))}>
              <span className="glyph ringed" data-running={row.state === "running"}><Icon name="cube" size={17}/></span>
              <b>{row.name}</b><code>{row.image}</code><small>{row.runtime?.label ?? "Local Docker"}</small><Status state={row.state}/>
            </button>)}
        </section> : <PageState icon={offline ? "server" : "cube"} busy={false}
          title={offline ? "No runtime connected" : "This engine has no containers"}
          actions={<button className="btn" onClick={() => offline ? navigate("Engine Center") : containers("")}>{offline ? "Open Engine Center" : "View containers"}</button>}>
          {offline ? "Check your runtime in Engine Center, then refresh." : "Containers will appear here when they are created on " + label + "."}
        </PageState>}
        <div className="overview-side">
          <div className="overview-title"><h2>Docker resources</h2></div>
          {resources.map(([page, key, icon]) => {
            const items = groups?.flatMap(g => g.data[key] as { builtin?: boolean }[]);
            const builtin = key === "networks" && !!items?.length && items.every(n => n.builtin);
            return <button key={page} className="overview-resource" aria-label={"View " + page} onClick={() => navigate(page)}>
              <Icon name={icon} size={18}/><b>{page}</b>
              <span data-small={builtin}>{items ? items.length + (builtin ? " built-in" : "") : "–"}</span><Icon name="chevron" size={14}/>
            </button>;
          })}
          <div className="overview-last">
            <div className="overview-title"><h2>Last request</h2>
              <button className="link" disabled title="API client is locked" aria-label="API client (locked)"
                onClick={() => navigate("API client")}><Icon name="lock" size={14}/>API client locked</button></div>
            {latest ? <>
              <div><strong data-failed={!latest.status || latest.status >= 400}>{latest.status || "Failed"}</strong><small>{latest.ms} ms</small></div>
              <p><b>{latest.method}</b><span title={latest.origin}>{latest.origin.replace(/^https?:\/\//, "")}</span></p>
            </> : <p>No API test recorded for this engine</p>}
          </div>
        </div>
      </div>
    </div>
  </main>;
}

function Metric({ title, percent, pair, tone, note }: {
  title: string; percent?: number | null; pair?: [number, number] | null; tone: string; note?: string;
}) {
  const value = pair ? pair[1] ? 100 * pair[0] / pair[1] : null : percent;
  const detail = pair ? gib(pair[0]) + " of " + gib(pair[1]) + " GiB" : note;
  return <section>
    <h2>{title}</h2>
    <strong>{value == null ? "–" : <>{Math.round(value)}<i>%</i></>}</strong>
    <small>{value == null ? (desktop || demo ? "Waiting for first sample" : "Desktop app only") : detail}</small>
    <div className="track" data-tone={tone}><i style={{ width: Math.min(100, value ?? 0) + "%" }}/></div>
  </section>;
}

function Rate({ name, tone, value }: { name: string; tone: string; value?: number | null }) {
  return <div className="overview-rate">
    <span className="dot" data-tone={tone}>{name}</span>
    <strong>{value == null ? "–" : kib(value)}{value != null && <small>KiB/s</small>}</strong>
  </div>;
}

function Traffic({ history }: { history: HostPoint[] }) {
  const now = history.at(-1)?.time ?? 0;
  const max = scaleMax(Math.max(0, ...history.flatMap(p => [p.rx, p.tx])) / 1024);
  const y = (bytes: number) => 289 - 249 * (bytes / 1024) / max;
  const line = (key: "rx" | "tx") => smoothPath(history.map(p => [893 * (1 - (now - p.time) / 40000), y(p[key])]));
  const start = history.length ? 893 * (1 - (now - history[0].time) / 40000) : 0;
  return <div className="traffic">
    {history.length > 1 ? <>
      <svg viewBox="0 0 893 316" preserveAspectRatio="none" role="img"
        aria-label="Host receive and transmit rates over the last 40 seconds, newest at right">
        <defs>{["mint","blue"].map(c => <linearGradient key={c} id={"traffic-" + c} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={"var(--color-" + c + ")"} stopOpacity=".3"/><stop offset="1" stopColor={"var(--color-" + c + ")"} stopOpacity="0"/>
        </linearGradient>)}</defs>
        {[40,123,206].map(v => <path key={v} d={"M0 " + v + "H893"} stroke="var(--color-line)" opacity=".6" vectorEffect="non-scaling-stroke"/>)}
        {(["rx","tx"] as const).map((key, i) => <g key={key}>
          <path d={line(key) + "V316H" + start + "Z"} fill={"url(#traffic-" + (i ? "blue" : "mint") + ")"}/>
          <path d={line(key)} fill="none" stroke={i ? "var(--color-blue)" : "var(--color-mint)"} strokeWidth={i ? 1.5 : 2} vectorEffect="non-scaling-stroke"/>
        </g>)}
      </svg>
      {[1, 2/3, 1/3].map((part, i) => <small key={part} style={{ left: 14, top: [22,105,188][i] }}>{Math.round(max * part)}</small>)}
      {["40 s","30 s","20 s","10 s"].map((name, i) => <small key={name} style={{ left: "calc(" + i * 24.1 + "% + 14px)", bottom: 7 }}>{name}</small>)}
      <small style={{ right: 14, bottom: 7 }}>Now</small>
    </> : <>
      <svg viewBox="0 0 893 316" preserveAspectRatio="none" aria-hidden="true">
        {[40,123,206].map(v => <path key={v} d={"M0 " + v + "H893"} stroke="var(--color-line)" opacity=".6" vectorEffect="non-scaling-stroke"/>)}
      </svg>
      <span>{desktop || demo ? "Waiting for first sample" : "Host metrics are available in the desktop app"}</span>
    </>}
  </div>;
}

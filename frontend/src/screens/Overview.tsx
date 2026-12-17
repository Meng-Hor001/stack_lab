import { demo, desktop, dockerDesktop, type Container } from "../inventory";
import { useOverview } from "../state/useOverview";
import { capacity, rate } from "../domain/overview";
import { rowKey } from "../domain/runtimes";
import { Header } from "../components/Header";
import { Sidebar } from "../components/Sidebar";
import { Status } from "../components/Status";
import type { Page } from "../domain/resources";

type Props = {
  snapshotServer: string;
  rows: Container[];
  time: string;
  error: string;
  header: React.ComponentProps<typeof Header>;
  navigate: (page: Page) => void;
  inspect: (id: string) => void;
  containers: (status: string) => void;
};

export function Overview({ snapshotServer, rows, time, error, header, navigate, containers, inspect }: Props) {
  const { metrics, history, sampled } = useOverview();
  const stale = !header.server && !!snapshotServer;
  const connected = !!header.server;
  const sources = header.sources ?? [];
  const running = rows.filter(r => r.state === "running").length;
  const stopped = rows.filter(r => r.state === "exited").length;
  const unhealthy = rows.filter(r => r.health === "unhealthy").length;
  const totals = [
    ["All containers", "", rows.length, "text-ink"],
    ["Running", "running", running, "text-mint"],
    ["Stopped", "exited", stopped, "text-soft"],
    ["Unhealthy", "unhealthy", unhealthy, unhealthy ? "text-danger" : "text-soft"],
  ] as const;
  const recent = [...rows].sort((a,b) => (Date.parse(b.created) || 0) - (Date.parse(a.created) || 0)).slice(0, 6);
  const max = Math.max(1, ...history.flatMap(m => [m.rx ?? 0, m.tx ?? 0]));
  const host = [
    { name: "CPU", value: metrics?.cpu == null ? "—" : Math.round(metrics.cpu) + "%", percent: metrics?.cpu },
    { name: "RAM", ...capacity(metrics?.memory ?? null) },
    { name: "Disk", ...capacity(metrics?.disk ?? null) },
  ];
  return <>
    <Header {...header} />
    <Sidebar page="Overview" navigate={navigate} />
    <main className="overview min-h-0 min-w-0 overflow-auto px-6 pb-6 max-[960px]:px-3" aria-busy={header.busy}>
      <div className="flex h-(--overview-title-height) items-center justify-between gap-3">
        <div><h1>Overview</h1>
          <div className="text-soft">{demo ? "Demo · Sample data" : "Local workstation"} · {time ? "Snapshot " + time : "Waiting for inventory"}</div>
        </div>
        {header.busy && <span role="status" className="text-soft">Refreshing overview…</span>}
        <button className="primary" onClick={() => containers("")}>View containers →</button>
      </div>
      {(stale || error || (!connected && !header.busy)) && <div className="mb-4 rounded-md border border-edge bg-raised p-3" role="alert" style={{whiteSpace:"pre-line"}}>
        {stale && <b className="text-danger">Stale snapshot · </b>}
        {error || "No runtime connected."} <button className="plain inline-flex text-mint" onClick={() => navigate("Engine Center")}>Check connections</button>
      </div>}
      <div className="grid grid-cols-4 gap-3 max-[880px]:grid-cols-2">
        {totals.map(([name,status,count,color]) => <button key={name} disabled={!connected}
          onClick={() => containers(status)} className="overview-card h-auto! flex-col items-stretch! gap-3! text-left">
          <span className="justify-between text-soft">{name}<i aria-hidden="true">↗</i></span>
          <strong className={"font-mono text-3xl " + color}>{connected || stale ? count : "—"}</strong>
          <div className="h-1 overflow-hidden rounded-full bg-line">
            <div className={"h-full bg-current " + color} style={{ width: rows.length ? count / rows.length * 100 + "%" : "0%" }} />
          </div>
        </button>)}
      </div>
      <div className="mt-4 grid items-start gap-4 min-[1070px]:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-4">
          <section className="overview-card">
            <div className="flex items-center justify-between">
              <h2>Local runtimes</h2>
              <button className="plain text-mint" onClick={() => navigate("Engine Center")}>Engine Center →</button>
            </div>
            {sources.map(source => {
              const group = rows.filter(r => demo || r.runtime === source);
              return <div key={source.engine} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t border-line py-3">
                <div className="min-w-0">
                  <span><i className="size-2 rounded-full bg-mint" />{source.label}</span>
                  <p className="truncate" title={source.connection?.socket}>{source.connection?.socket ?? "Simulated runtime"}</p>
                </div>
                <div className="text-right tabular-nums">{group.length} total
                  <p>{group.filter(r => r.state === "running").length} running · {source.images_unavailable ? "Images unavailable" : source.images.length + " image tags"}</p>
                </div>
              </div>;
            })}
            {!sources.length && <p>{header.busy ? "Checking connections…" : "No connected runtimes"}</p>}
            {!!header.failures?.length && <p>Unavailable · {header.failures.join(", ")}</p>}
          </section>
          <section className="overview-card">
            <h2 className="mb-3">Recently created</h2>
            {recent.map(row => <button key={rowKey(row)} disabled={!connected}
              onClick={() => inspect(rowKey(row))}
              className="grid h-auto! w-full grid-cols-[minmax(0,1fr)_minmax(105px,28%)_112px] rounded-none border-0 border-t border-line bg-transparent px-0 py-3 text-left">
              <div className="min-w-0"><span className="block! truncate font-semibold">{row.name}</span>
                <div className="truncate text-xs text-muted">{row.compose_project ? [row.compose_project,row.compose_service].filter(Boolean).join(" / ") : row.image}</div>
              </div>
              <div className="truncate text-soft">{row.runtime?.label ?? "Demo"}</div>
              {row.health === "unhealthy" ? <span className="text-danger">Unhealthy</span> : <Status state={row.state} />}
            </button>)}
            {!recent.length && <p>{connected ? "No containers yet." : "Inventory unavailable."}</p>}
          </section>
        </div>
        <div className="grid min-w-0 gap-4">
          <section className="overview-card">
            <h2>Host resources</h2>
            <p>{demo ? "Simulated values" : dockerDesktop ? "Host metrics are available on Linux." : sampled ? "Sampled " + sampled : desktop ? "Waiting for host metrics" : "Desktop app required"}</p>
            {host.map(card => <div key={card.name} className="my-5">
              <div className="mb-2 flex justify-between">{card.name}<code className="text-sm text-ink">{card.value}</code></div>
              <div className="h-1.5 overflow-hidden rounded-full bg-line">
                {card.percent != null && <div className="h-full bg-mint" style={{width: Math.min(100,Math.max(0,card.percent))+"%"}} />}
              </div>
            </div>)}
          </section>
          <section className="overview-card">
            <h2>Host network</h2>
            <p>Receive and transmit · {demo ? "Sample data" : "Last 20 samples"}</p>
            <div className="mt-4 flex flex-wrap justify-between gap-2 font-mono">
              <span className="text-mint">↓ {rate(metrics?.rx)}</span>
              <span className="text-[#98bcff]">↑ {rate(metrics?.tx)}</span>
            </div>
            {history.some(m => m.rx != null || m.tx != null) && <div className="mt-3 flex h-24 items-end gap-1 border-b border-line bg-field p-2" aria-hidden="true">
              {history.map((m,i) => <div className="flex h-full flex-1 items-end gap-px" key={i}>
                <i className="flex-1 bg-mint" style={{height: (m.rx ?? 0)/max*100+"%"}} />
                <i className="flex-1 bg-[#98bcff]" style={{height: (m.tx ?? 0)/max*100+"%"}} />
              </div>)}
            </div>}
          </section>
        </div>
      </div>
    </main>
  </>;
}

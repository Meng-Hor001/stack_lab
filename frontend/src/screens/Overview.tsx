import { useState } from "react";
import { demo, desktop, type Container } from "../inventory";
import { useWorkspaces } from "../state/Workspaces";
import { useOverview, useResourceSummary } from "../state/useOverview";
import { bridgeInfo, capacity, rate, type Activity } from "../domain/overview";
import { rowKey } from "../domain/runtimes";
import { Header } from "../components/Header";
import { Sidebar } from "../components/Sidebar";
import { SshProfile } from "./SshProfile";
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

function Meter({ percent, blue = false }: { percent: number; blue?: boolean }) {
  return <div className="h-[5px] overflow-hidden rounded-sm bg-line">
    <div className={blue ? "h-full rounded-sm bg-[#98bcff]" : "h-full rounded-sm bg-mint"}
      style={{ width: Math.min(100, Math.max(0, percent)) + "%" }} />
  </div>;
}

const resources: [ResourcePage, string][] = [
  ["Networks", "Docker networks"], ["Images", "Local engine images"], ["Volumes", "Named volumes"],
];

export function Overview(props: Props) {
  const { snapshotServer, rows, time, error, header, navigate, containers, latest } = props;
  const { current } = useWorkspaces();
  const [ssh, setSsh] = useState(false);
  const { metrics, sampled } = useOverview();
  const { data, issue } = useResourceSummary(header.sources) ?? {};
  const name = current?.name ?? "Development";
  const label = demo ? "Demo" : header.sources?.map(s => s.label).join(" + ") || "Local runtimes";
  const stale = !header.server && !!snapshotServer;
  const running = rows.filter(r => r.state === "running").length;
  const stopped = rows.filter(r => r.state === "exited").length;
  const other = rows.length - running - stopped;
  const total = rows.length + (rows.length === 1 ? " container" : " containers");
  const counts = running + " running · " + stopped + " stopped" + (other ? " · " + other + " other" : "");
  const sizes = (["networks", "images", "volumes"] as const).map(key =>
    data?.reduce((sum, group) => sum + group[key].length, 0));
  const unhealthy = rows.filter(row => row.health === "unhealthy").length;
  const scale = Math.max(2500000, metrics?.rx ?? 0, metrics?.tx ?? 0);
  const waiting = desktop && !metrics ? "Waiting for first sample" : "Sample unavailable";
  const cards = [
    { title: "CPU", value: metrics?.cpu == null ? "—" : Math.round(metrics.cpu) + "%",
      percent: metrics?.cpu, note: (metrics?.cores ?? "—") + " logical cores · host utilization" },
    { title: "RAM", ...capacity(metrics?.memory ?? null), note: "Host memory in use" },
    { title: "Disk", ...capacity(metrics?.disk ?? null), note: "Root filesystem in use" },
    { title: "Host network", value: rate(metrics?.rx), percent: null,
      note: "Rx " + rate(metrics?.rx) + " · Tx " + rate(metrics?.tx) },
  ];
  const test = latest && latest.workspace === current?.id && latest.server === header.server ? latest : null;
  const connection = header.server ? (demo ? "Demo · Sample data" : "Connected") : stale ? "Disconnected · Stale snapshot" : "Disconnected";
  function go(page: Page) {
    setSsh(false);
    navigate(page);
  }
  return <>
    <Header {...header} />
    <Sidebar page="Overview" navigate={go} />
    {ssh ? <SshProfile workspace={name} back={() => setSsh(false)} /> :
    <main className="overview min-h-0 min-w-0 overflow-auto px-6 pb-6 max-[960px]:px-3" aria-busy={header.busy}>
      <div className="flex h-(--overview-title-height) items-start justify-between pt-4">
        <div className="min-w-0">
          <h1 className="text-[23px] leading-[30px]">Overview</h1>
          <code className="mt-2 block truncate text-xs">{label}　·　{name} workspace</code>
        </div>
        <button className="w-[140px]" onClick={() => setSsh(true)}>Open SSH</button>
      </div>
      {!!header.failures?.length && <button className="plain text-soft" onClick={() => go("Engine Center")}>Unavailable · {header.failures.join(", ")}</button>}
      {error && <p className="mx-0 text-danger" role="alert">{error} Use Refresh to retry.</p>}
      {issue && <p className="mx-0 text-danger" role="alert">Resource inventory unavailable. {issue}</p>}
      <section className="grid min-h-[76px] grid-cols-[25%_1fr_auto] items-center rounded-md border border-line bg-raised px-[15px]">
        <div className="min-w-0"><h2>Local workstation</h2>
          <code className="mt-2 block truncate text-xs">{header.sources?.[0]?.connection?.socket.startsWith("npipe:") ? "Named pipe" : "Unix socket"} · {label}</code>
        </div>
        <span className={"self-start mt-4 text-xs " + (header.server ? "text-mint" : "text-danger")}>
          <i className="size-1.5 rounded-full bg-current" />{connection}
        </span>
        <code className="min-w-[225px] text-xs max-[950px]:min-w-0">{sampled ? "Sampled at " + sampled :
          time ? "Snapshot " + time : header.busy ? "First scan" : "No snapshot"}</code>
      </section>
      <div className="mt-(--overview-gap) grid grid-cols-4 gap-4 max-[960px]:grid-cols-2">
        {cards.map(card => <section key={card.title} className="overview-card min-h-[120px]">
          <h2>{card.title}</h2>
          <strong className="mt-1.5 block truncate text-[23px] leading-[30px]">{card.value}</strong>
          <p className="truncate">{card.value === "—" ? waiting : card.note}</p>
          {card.percent != null && <div className="mt-2"><Meter percent={card.percent} blue={card.title === "Disk"} /></div>}
        </section>)}
      </div>
      <div className="mt-(--overview-gap) grid gap-[18px] min-[1050px]:grid-cols-[minmax(0,676fr)_minmax(0,494fr)]">
        <section className="overview-card min-h-[337px]">
          <h2>Docker resources</h2><p>Inventory across connected runtimes</p>
          <div className="mt-3 flex h-16 items-center justify-between rounded-md border border-line bg-field px-3">
            <div><strong className="text-base">{snapshotServer ? total : "Inventory unavailable"}</strong>
              <p>{rows.length ? counts : snapshotServer ? "No containers yet" : "Connect an engine to load inventory"}</p>
            </div>
            <button className="w-[140px]" disabled={!header.server} onClick={() => containers("")}>{rows.length ? "All containers" : "Containers"}</button>
          </div>
          <div className="mt-4">
            {resources.map(([page, description], index) => <div key={page}
              className="grid h-[55px] last:h-[36px] grid-cols-[24%_43%_1fr_15%] items-center border-t border-line">
              <b>{page}</b><small className="text-xs text-muted">{description}</small>
              <code className="text-xs">{sizes[index] ?? "—"}{index === 0 && sizes[0] && data?.every(group => group.networks.every(n => n.builtin)) ? " built-in" : ""}</code>
              <button className="plain" aria-label={"View " + page} onClick={() => go(page)}>View</button>
            </div>)}
          </div>
          {rows.length > 0 && <div className="-mt-1 flex gap-2">
            <button className="plain w-[116px]" disabled={!header.server} onClick={() => containers("running")}>Running</button>
            <button className="plain w-[116px]" disabled={!header.server} onClick={() => containers("exited")}>Stopped</button>
            <button className="plain" disabled={!header.server} onClick={() => containers("unhealthy")}>Unhealthy · {unhealthy}</button>
          </div>}
        </section>
        <section className="overview-card min-h-[337px]">
          <div className="flex items-center justify-between"><h2>Network activity</h2>
            {metrics?.rx != null && <code className="text-xs">Scale · 0–{rate(scale)}</code>}
          </div>
          <p>Host traffic and Docker topology</p>
          <div className="mt-[18px]">
            {[metrics?.rx, metrics?.tx].map((value, i) => <div key={i} className="h-[60px]">
              <div className="mb-[10px] flex justify-between text-soft">{i ? "Transmit" : "Receive"}
                <code className="w-[26%] text-[13px] text-ink">{rate(value)}</code></div>
              {value != null && <Meter percent={value / scale * 100} blue={i === 1} />}
            </div>)}
          </div>
          <div className="border-t border-line pt-4"><b>Docker bridge</b>
            <p className="truncate">{issue ? "Inventory unavailable" : data?.map(group => bridgeInfo(group)).join(" · ") ?? "Waiting for inventory"}</p>
            <button className="mt-5 w-[163px]" onClick={() => go("Networks")}>View Docker networks</button>
          </div>
        </section>
      </div>
      <div className="mt-(--overview-gap) grid gap-[18px] min-[1050px]:grid-cols-[minmax(0,728fr)_minmax(0,442fr)]">
        <section className="overview-card flex min-h-(--overview-footer-height) flex-col">
          <h2>API client activity</h2><p>Latest test from this workspace</p>
          {test ? <>
            <code className="mt-4 truncate text-[13px] text-ink">{test.method}　{test.target}</code>
            <span className={"mt-4 text-xs " + (test.status < 400 ? "text-mint" : "text-danger")}>
              <i className="size-1.5 rounded-full bg-current" />{test.status}{test.status === 200 ? " OK" : ""}
              <code className="ml-6 text-xs">{test.ms} ms · {test.bytes} B</code>
            </span>
          </> : <p className="mt-4! text-[13px]!">No API test recorded for this target.</p>}
          <button className="mt-auto mb-2 w-[144px]" onClick={() => go("API client")}>Open API Client</button>
        </section>
        <section className="overview-card flex min-h-(--overview-footer-height) flex-col">
          <h2>SSH access · Preview</h2><p>Connect to a remote server</p>
          <p className="mt-4! text-[13px]!">Preview an SSH profile. Remote connections are not available yet.</p>
          <button className="mt-auto mb-2 w-[168px]" onClick={() => setSsh(true)}>Connect over SSH</button>
        </section>
      </div>
      {header.busy && <div role="status" className="fixed right-7 bottom-7 w-[364px] max-w-[86vw] rounded-md border border-edge bg-raised p-5 text-soft shadow-lg">Refreshing overview…</div>}
      {rows.length > 0 && <section className="overview-card mt-4">
        <h2>Recently created</h2>
        {[...rows].sort((a,b) => Date.parse(b.created) - Date.parse(a.created)).slice(0,6).map(row =>
          <button className="plain w-full justify-between!" key={rowKey(row)} disabled={!header.server}
            onClick={() => props.inspect(rowKey(row))}>
            <b className="truncate">{row.name}</b>
            <span>{row.runtime?.label ?? "Demo"} · {row.state}</span>
          </button>)}
      </section>}
    </main>}
  </>;
}

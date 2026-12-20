import { useEffect, useState } from "react";
import { demo, desktop } from "../inventory";
import { bytes, csv, memoryPercent, percent, sorted, totals, type Sort } from "../domain/monitoring";
import type { Page } from "../domain/resources";
import type { Monitoring as State } from "../state/useMonitoring";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Icon } from "../components/Icon";
import { PageState } from "../components/PageState";
import { Sparkline, UsageChart } from "../components/UsageChart";
import "./Monitoring.css";

const ranges = [["5 min", 300000], ["15 min", 900000], ["1 hour", 3600000]] as const;
const columns: [Sort, string][] = [["name", "Container"], ["cpu", "CPU"], ["memory", "Memory"], ["network", "Network in / out"], ["disk", "Disk read / write"]];
const size = (value: number | null | undefined) => bytes(value).join(" ").trim();
const rate = (value: number | null | undefined) => value == null ? "–" : size(value) + "/s";

export function Monitoring({ state, connected, busy, navigate, inspect }: {
  state: State; connected: boolean; busy: boolean; navigate: (page: Page) => void; inspect: (key: string) => void;
}) {
  const { series, settings, paused, updated, active } = state;
  const [range, setRange] = useState<number>(ranges[0][1]);
  const [sort, order] = useState<Sort>("cpu");
  const [query, search] = useState("");
  const [chosen, choose] = useState("");
  const [dialog, open] = useState<"alerts" | null>(null);
  const [draft, edit] = useState({ cpu: "", memory: "", background: false });
  const rows = sorted(series.values(), sort);
  const shown = rows.filter(row => (row.name + " " + row.source.label).toLowerCase().includes(query.trim().toLowerCase()));
  const sum = totals(series.values());
  const running = rows.filter(row => row.live).length;
  const selected = series.get(chosen);
  // Follow one container until the user picks another, even when the order changes.
  useEffect(() => { if (!selected && rows.length) choose(rows[0].key); }, [selected, rows.length]);

  function setup() {
    edit({ cpu: String(settings.cpu ?? ""), memory: String(settings.memory ?? ""), background: settings.background });
    open("alerts");
  }
  const limit = (value: string, max: number) => value.trim() === "" ? null : /^\d+(\.\d+)?$/.test(value.trim()) && Number(value) >= 1 && Number(value) <= max ? Number(value) : undefined;
  const cpu = limit(draft.cpu, 100000), memory = limit(draft.memory, 100);
  function save() {
    if (cpu === undefined || memory === undefined) return;
    state.save({ cpu, memory, background: draft.background });
    open(null);
  }
  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv(series.values(), updated - range)], { type: "text/csv" }));
    link.download = "stacklab-metrics.csv";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  const status = paused ? "Paused" : updated ? "Every 5 s" + (demo ? ", simulated" : "") : "";
  const gauge = (text: string, value: string, note: string) => <section><h2>{text}</h2><strong>{value}</strong><small>{note}</small></section>;
  const alerting = (key: string, measure: "cpu" | "memory") => active.some(alert => alert.key === key && alert.measure === measure);

  return <main className="screen monitoring">
    <div className="page-head"><h1>Monitoring</h1><small role="status">{status}</small><div className="spacer"/>
      <button className="btn" onClick={setup}>Alerts</button>
      <button className="btn" disabled={!rows.length} onClick={download}>Export CSV</button>
      <button className="btn" disabled={!connected && !paused} onClick={() => state.pause(!paused)}>{paused ? "Resume" : "Pause"}</button>
    </div>
    {!rows.length ? <PageState icon={connected ? "cube" : "server"} busy={false}
      title={!desktop && !demo ? "Open the desktop app to monitor containers" : !connected ? busy ? "Connecting…" : "No runtime connected" : !updated ? "Reading metrics…" : "No running containers"}
      actions={(desktop || demo) && !busy && (!connected || updated > 0) && <button className="btn" onClick={() => navigate(connected ? "Containers" : "Engine Center")}>{connected ? "View containers" : "Open Engine Center"}</button>}>
      {connected ? "Start a container to see its CPU, memory, network and disk use." : "Check your runtime in Engine Center, then return to this page."}</PageState> :
    <div className="monitoring-body">
      {active.length > 0 && <div className="banner banner-amber" role="alert"><Icon name="info" size={18}/>
        <div><strong>{active.length === 1 ? "1 limit exceeded" : active.length + " limits exceeded"}</strong>
          {active.slice(0, 3).map(alert => `${alert.name}: ${alert.measure === "cpu" ? "CPU" : "memory"} ${percent(alert.value)}, limit ${alert.limit}%`).join(" · ")}{active.length > 3 && " · and " + (active.length - 3) + " more"}</div></div>}
      {(state.failed.length > 0 || state.omitted > 0) && !paused && <p className="monitoring-note"><Icon name="info" size={14}/>
        {state.failed.length > 0 ? "No reading from " + state.failed.join(", ") : (state.omitted === 1 ? "1 running container" : state.omitted + " running containers") + " did not return a reading"}</p>}
      <div className="monitoring-totals">
        {gauge("Running", String(running), rows.length > running ? rows.length - running + " no longer reporting" : "containers")}
        {gauge("CPU", percent(sum.cpu), "100% is one core")}
        {gauge("Memory", size(sum.memory), "used by containers")}
        {gauge("Network", rate(sum.rx), rate(sum.tx) + " sent")}
        {gauge("Disk", rate(sum.disk_read), rate(sum.disk_write) + " written")}
      </div>
      <div className="monitoring-tools">
        <div className="segmented" role="group" aria-label="Time range">
          {ranges.map(([name, value]) => <button key={value} aria-pressed={range === value} onClick={() => setRange(value)}>{name}</button>)}</div>
        <input type="search" aria-label="Filter containers" placeholder="Filter by container or runtime" value={query} onChange={event => search(event.target.value)}/>
      </div>
      <div className="monitoring-split">
        <div className="usage-scroll"><table className="usage-table">
          <thead><tr>{columns.map(([key, name]) => <th key={key} scope="col" aria-sort={sort === key ? key === "name" ? "ascending" : "descending" : undefined}>
            <button onClick={() => order(key)}>{name}{sort === key && <Icon name={key === "name" ? "asc" : "desc"} size={12}/>}</button></th>)}</tr></thead>
          <tbody>{shown.map(row => {
            const last = row.live ? row.points.at(-1) : undefined;
            const used = memoryPercent(last);
            return <tr key={row.key} data-selected={row.key === selected?.key} onClick={() => choose(row.key)}>
              <th scope="row"><button aria-pressed={row.key === selected?.key} title={row.name}>{row.name}</button><small>{row.live ? row.source.label : "No current reading"}</small></th>
              <td data-alert={alerting(row.key, "cpu")}><div><b>{percent(last?.cpu)}</b><Sparkline points={row.points} measure="cpu" now={updated}/></div></td>
              <td data-alert={alerting(row.key, "memory")}><b>{size(last?.memory)}</b><small>{used === null ? "" : percent(used) + " of " + size(last?.limit)}</small></td>
              <td><b>{rate(last?.rx)}</b><small>{rate(last?.tx)}</small></td>
              <td><b>{rate(last?.disk_read)}</b><small>{rate(last?.disk_write)}</small></td>
            </tr>;
          })}</tbody></table>
          {!shown.length && <p>No container matches this filter.</p>}</div>
        {selected && <aside aria-label={"History for " + selected.name}>
          <header><div><h2 title={selected.name}>{selected.name}</h2><small>{selected.source.label}</small></div>
            <button className="btn small" disabled={!selected.live} onClick={() => inspect(selected.key)}>Open container</button></header>
          <UsageChart title="CPU" points={selected.points} range={range} now={updated} format={percent} lines={[{ measure: "cpu", name: "CPU", tone: "mint" }]}/>
          <UsageChart title="Memory" binary points={selected.points} range={range} now={updated} format={size} lines={[{ measure: "memory", name: "Memory", tone: "mint" }]}/>
          <UsageChart title="Network" binary points={selected.points} range={range} now={updated} format={rate}
            lines={[{ measure: "rx", name: "Received", tone: "mint" }, { measure: "tx", name: "Sent", tone: "blue" }]}/>
          <UsageChart title="Disk" binary points={selected.points} range={range} now={updated} format={rate}
            lines={[{ measure: "disk_read", name: "Read", tone: "mint" }, { measure: "disk_write", name: "Written", tone: "blue" }]}/>
        </aside>}
      </div>
    </div>}
    <ConfirmDialog open={dialog === "alerts"} title="Monitoring alerts" confirm="Save alerts" blocked={cpu === undefined || memory === undefined}
      description="Get a notice in StackLab when a container stays above a limit for three readings in a row. Leave a field blank to turn it off."
      onClose={() => open(null)} onConfirm={save}>
      <div className="monitoring-limits">
        <label className="field">CPU limit (%)<input inputMode="decimal" value={draft.cpu} placeholder="Off" aria-invalid={cpu === undefined} onChange={event => edit({ ...draft, cpu: event.target.value })}/>
          <small>100% is one full core, so 250% is two and a half.</small></label>
        <label className="field">Memory limit (%)<input inputMode="decimal" value={draft.memory} placeholder="Off" aria-invalid={memory === undefined} onChange={event => edit({ ...draft, memory: event.target.value })}/>
          <small>Share of the container’s memory limit, or of host memory if it has none.</small></label>
        <label className="monitoring-check"><input type="checkbox" className="sl-check" checked={draft.background} onChange={event => edit({ ...draft, background: event.target.checked })}/>
          <span>Keep monitoring while other pages are open or the window is hidden</span></label>
      </div>
      {state.log.length > 0 && <div className="monitoring-log"><h3>This session</h3>{state.log.map((alert, i) => <p key={i}>
        <time>{new Date(alert.time).toLocaleTimeString()}</time><b>{alert.name}</b>{alert.measure === "cpu" ? "CPU" : "Memory"} {percent(alert.value)}, limit {alert.limit}%</p>)}</div>}
    </ConfirmDialog>
  </main>;
}

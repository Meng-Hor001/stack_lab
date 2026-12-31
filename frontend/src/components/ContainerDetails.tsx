import { useEffect, useRef, useState, type ReactNode } from "react";
import { demoLogs } from "../demo/requests";
import { bytes, currentUsage, percent, seriesKey, type Series } from "../domain/monitoring";
import { parseLog } from "../domain/logs";
import { isRemote } from "../domain/runtimes";
import { demo, desktop, engine, healthPort, localHttps, openLocalPort, runtimeClient, type Container } from "../inventory";
import { commandError } from "../ipc/errors";
import { ContainerFiles } from "./ContainerFiles";
import { ContainerGlyph } from "./ContainerGlyph";
import { Icon } from "./Icon";
import { Status } from "./Status";
import { Sparkline, UsageChart } from "./UsageChart";

type Props = {
  row: Container;
  busy: boolean;
  /** This container is being started right now. */
  starting?: boolean;
  series?: Map<string, Series>;
  /** Opens the full log panel. */
  logs: () => void;
  terminal: () => void;
  start: () => void;
  metrics: () => void;
  test: (port: string) => void;
  close: () => void;
  tell: (message: string) => void;
  fail: (message: string) => void;
  children?: ReactNode;
};
const tabs = ["Overview", "Logs", "Stats", "Terminal", "Files"] as const;
const restartNames: Record<string, string> = { no: "Off", always: "Always", "unless-stopped": "Unless stopped", "on-failure": "After a failure" };
const size = (value: number | null | undefined) => bytes(value).join(" ").trim();
const rate = (value: number | null | undefined) => value == null ? "–" : size(value) + "/s";

function Timestamp({ value }: {value: string}) {
  const date = new Date(value);
  return <time title={value}>{Number.isNaN(date.valueOf()) ? value :
    date.toLocaleString(undefined, {dateStyle:"medium", timeStyle:"short"})}</time>;
}

/** The newest lines, read once. The full panel follows the log live. */
function RecentLogs({ row, count, open, busy, full = false }: { row: Container; count: number; open: () => void; busy: boolean;
  /** The Logs tab reads like a terminal: whole lines, newest at the bottom. */
  full?: boolean }) {
  const end = useRef<HTMLElement>(null);
  const [lines, show] = useState<string[] | undefined>(demo ? demoLogs(row.id) : undefined);
  const [error, fail] = useState("");
  useEffect(() => {
    if (!desktop) return;
    let live = true;
    runtimeClient(row.runtime?.engine ?? engine).recentLogs(row.id)
      .then(next => { if (live) show(next); }, reason => { if (live) fail(commandError(reason).message); });
    return () => { live = false; };
  }, [row.id, row.started, row.state]);
  useEffect(() => { if (full) end.current?.scrollIntoView({ block: "end" }); }, [full, lines]);
  const newest = lines?.slice(-count) ?? [];
  return <section ref={end} className="recent-logs" data-full={full}><h3>Recent logs<button className="link" disabled={busy} onClick={open}>Open logs</button></h3>
    {error ? <p>{error}</p> : !lines ? <p role="status">{desktop ? "Loading logs…" : "Logs require the desktop app"}</p> : !lines.length ? <p>No recent logs</p> :
      (full ? newest : newest.reverse()).map((line, i) => {
        const { time, message, severity } = parseLog(line.replace(/ ?\[(?:stdout|stderr)\]$/, ""));
        const failed = severity === "error" || / 5\d\d(?:\s|$)/.test(message);
        return <div key={i} data-tone={failed ? "danger" : severity === "warn" || / 4\d\d(?:\s|$)/.test(message) ? "amber" : undefined}>
          {time && <time>{time.slice(0, 8)}</time>}<span title={message}>{message}</span></div>;
      })}
  </section>;
}

export function ContainerDetails({ row, busy, series, logs, terminal, start, starting, metrics, test, close, tell, fail, children }: Props) {
  const [tab, open] = useState<typeof tabs[number]>("Overview");
  const [routes, route] = useState<string[]>([]);
  const active = row.state === "running";
  const remote = isRemote(row.runtime);
  useEffect(() => {
    if (!desktop || !active || remote) return;
    let live = true;
    // Local HTTPS is optional, so a missing route is not an error here.
    localHttps(`container:${row.id}`).then(next => { if (live) route(next); }, () => {});
    return () => { live = false; };
  }, [row.id, active]);
  async function copy(value: string, label: string) {
    try { await navigator.clipboard.writeText(value); tell(label + " copied."); }
    catch { fail("Clipboard unavailable."); }
  }
  const started = row.started && !row.started.startsWith("0001");
  const history = row.runtime ? series?.get(seriesKey(row.runtime, row.id)) : series && [...series.values()].find(({ id }) => id === row.id);
  const now = history?.points.at(-1)?.time ?? 0;
  const used = series && currentUsage(series, row, Date.now());
  const web = active && !remote ? row.ports.filter(healthPort) : [];
  return <div className="container-details">
    <div className="inspector-top">
      <div><ContainerGlyph image={row.image} running={active}/>
        <div><h2 title={row.name}>{row.name}</h2><button className="plain" title={"Copy image name " + row.image} aria-label="Copy image name" onClick={() => copy(row.image, "Image name")}>{row.image}</button></div>
        <Status state={row.state} failed={!active && !!(row.diagnosis || row.startup_issue)}/>
        <button className="icon-btn" aria-label="Close container details" disabled={busy} onClick={close}><Icon name="close" size={16}/></button></div>
      <div className="text-tabs" role="group" aria-label="Container details">{tabs.map(name => <button key={name} aria-pressed={tab === name}
        disabled={busy && name === "Terminal"} onClick={() => name === "Terminal" ? terminal() : open(name)}>{name}</button>)}</div>
    </div>
    <div className="inspector-scroll">
    {tab === "Overview" ? <>
      {row.startup_issue && <div role="alert" className="banner banner-danger"><Icon name="info" size={16}/>{row.startup_issue}</div>}
      {!row.startup_issue && row.diagnosis && <div role="alert" className="banner banner-danger diagnosis">
        <Icon name="info" size={16}/>
        <div><strong>{row.diagnosis.title}</strong>{row.diagnosis.detail}
          <button className="link" disabled={busy} onClick={logs}>View logs</button></div>
      </div>}
      {["created", "exited"].includes(row.state) && <section><button className="btn primary start-container" disabled={busy} onClick={start}>{starting ? "Starting…" : <><Icon name="start" size={16}/>Start container</>}</button></section>}
      <section className="open-at" aria-label="Published ports"><h3>Open at</h3>
        {routes.map(url => <div key={url} data-route><code title={url}>{url.replace("https://", "")}</code>
          <button className="icon-btn" aria-label={"Copy " + url} title="Copy address" onClick={() => copy(url, "Address")}><Icon name="copy" size={14}/></button></div>)}
        {row.ports.map((port, i) => {
          const address = (port.ip === "" || port.ip === "0.0.0.0" || port.ip === "::" ? "127.0.0.1" : port.ip.includes(":") ? "[" + port.ip + "]" : port.ip) + ":" + port.host;
          return <div key={i}><code title={remote ? "On the remote host" : active ? address : "Opens when the container runs"}>{remote ? "Remote port " + port.host : address}</code>
            <small>to {port.target}</small>
            {web.length > 1 && web.includes(port) && <button className="icon-btn" disabled={busy} aria-label={"Test port " + port.host} title={"Test port " + port.host + " in TestLab"} onClick={() => test(port.host)}><Icon name="api" size={14}/></button>}
            <button className="icon-btn" aria-label={"Copy " + address} title="Copy address" onClick={() => copy(address, "Address")}><Icon name="copy" size={14}/></button></div>;
        })}
        {!row.ports.length && <p>This container has no port to open from your computer.</p>}
        {row.ports.length > 0 && <div className="open-actions">
          <button className="btn small" disabled={busy || !web.length || !desktop} title={demo ? "Demo containers have no real address" : !web.length ? "Needs a running container with a published TCP port" : undefined}
            onClick={() => openLocalPort(Number(web[0].host)).catch(reason => fail(commandError(reason).message))}>Open in browser</button>
          <button className="btn small" disabled={busy || !web.length} onClick={() => test(web[0].host)}>Open in TestLab</button>
        </div>}
      </section>
      {active && <section className="usage-now">
        {([["CPU", "cpu", percent(used?.cpu)], ["Memory", "memory", size(used?.memory)]] as const).map(([name, measure, text]) => <div key={name}>
          <h3>{name}</h3><b>{text}</b>{history && <Sparkline points={history.points} measure={measure} now={now}/>}</div>)}
      </section>}
      <section><dl>
        <dt>Container ID</dt><dd title={row.id}>{row.id.slice(0,12)}<button className="icon-btn" aria-label="Copy full ID" title="Copy full ID" onClick={() => copy(row.id, "ID")}><Icon name="copy" size={14}/></button></dd>
        <dt>Network</dt><dd>{row.networks.join(", ") || "None"}</dd>
        <dt>Mounts</dt><dd>{row.mounts.join(", ") || "None"}</dd>
        <dt>Auto restart</dt><dd>{restartNames[row.limits?.restart || "no"] ?? row.limits?.restart}</dd>
      </dl></section>
      <RecentLogs row={row} count={4} open={logs} busy={busy}/>
      <details><summary>More details<Icon name="chevron" size={14}/></summary><dl>
        <dt>Engine</dt><dd>{row.runtime?.label ?? "Local Docker"}</dd>
        {row.compose_project && <><dt>Project</dt><dd>{row.compose_project}</dd></>}
        {row.compose_service && <><dt>Service</dt><dd>{row.compose_service}</dd></>}
        <dt>Health</dt><dd>{row.health}</dd>
        <dt>Created</dt><dd><Timestamp value={row.created}/></dd>
        <dt>Last start</dt><dd>{started ? <Timestamp value={row.started!}/> : "Not started"}</dd>
        <dt>CPU limit</dt><dd>{row.limits?.cpu ? row.limits.cpu / 1000 + " cores" : "Unlimited"}</dd>
        <dt>Memory limit</dt><dd>{row.limits?.memory ? row.limits.memory + " MiB" : "Unlimited"}</dd>
        <dt>CPU affinity</dt><dd>{row.limits?.affinity ?? "All available"}</dd>
        <dt>PID limit</dt><dd>{row.limits?.pids ?? "Engine default"}</dd>
        <dt>RAM + swap</dt><dd>{row.limits?.swap ? row.limits.swap + " MiB" : "Engine default"}</dd>
        {row.restarts != null && <><dt>Restarts</dt><dd>{row.restarts}</dd></>}
      </dl></details>
      {children}
    </> : tab === "Logs" ? <RecentLogs full row={row} count={100} open={logs} busy={busy}/> :
      tab === "Files" ? <ContainerFiles key={JSON.stringify([row.runtime?.server, row.runtime?.engine, row.id, row.state, row.started])} row={row} busy={busy}/> :
      !active || !history ? <p className="inspector-note">{active ? "Waiting for the first reading…" : "Start the container to see its usage."}</p> : <>
        <UsageChart title="CPU" points={history.points} range={300000} now={now} format={percent} lines={[{ measure: "cpu", name: "CPU", tone: "mint" }]}/>
        <UsageChart title="Memory" binary points={history.points} range={300000} now={now} format={size} lines={[{ measure: "memory", name: "Memory", tone: "mint" }]}/>
        <UsageChart title="Network" binary points={history.points} range={300000} now={now} format={rate}
          lines={[{ measure: "rx", name: "Received", tone: "mint" }, { measure: "tx", name: "Sent", tone: "blue" }]}/>
        <p className="inspector-note"><button className="link" disabled={busy} onClick={metrics}>Open live metrics</button></p>
      </>}
    </div>
  </div>;
}

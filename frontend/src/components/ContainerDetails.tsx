import type { ReactNode } from "react";
import { removable } from "../domain/containers";
import { ContainerTools } from "./ContainerTools";
import { healthPort, type Action, type Container } from "../inventory";
import { isRemote } from "../domain/runtimes";
import { Icon } from "./Icon";
import { Status } from "./Status";

type Props = {
  row: Container;
  busy: boolean;
  focus: () => void;
  metrics: () => void;
  test: (port: string) => void;
  show: (action: Action | "resume") => void;
  tell: (message: string) => void;
  fail: (message: string) => void;
  children?: ReactNode;
};

function Timestamp({ value }: {value: string}) {
  const date = new Date(value);
  return <time title={value}>{Number.isNaN(date.valueOf()) ? value :
    date.toLocaleString(undefined, {dateStyle:"medium", timeStyle:"short"})}</time>;
}

export function ContainerDetails({ row, busy, focus, metrics, test, show, tell, fail, children }: Props) {
  const active = row.state === "running";
  async function copy(value: string, label: string) {
    try { await navigator.clipboard.writeText(value); tell(label + " copied."); }
    catch { fail("Clipboard unavailable."); }
  }
  const started = row.started && !row.started.startsWith("0001");
  return <div className="container-details">
    <div className="container-identity">
      <span className="glyph" data-running={active}><Icon name="cube" size={22}/></span>
      <div><h3 title={row.name}>{row.name}</h3><span><Status state={row.state}/>{row.health}</span></div>
    </div>
    {row.startup_issue && <div role="alert" className="banner banner-danger"><Icon name="info" size={16}/>{row.startup_issue}</div>}
    {!row.startup_issue && row.diagnosis && <div role="alert" className="banner banner-danger diagnosis">
      <Icon name="info" size={16}/>
      <div><strong>{row.diagnosis.title}</strong>{row.diagnosis.detail}
        <button className="link" disabled={busy} onClick={focus}>View logs</button></div>
    </div>}
    <div className="detail-tools">
      <button className="btn" aria-label="View logs" disabled={busy} onClick={focus}>Logs</button>
      <button className="btn" disabled={busy || !active} title={active ? "" : "Start the container to see metrics"} onClick={metrics}>Metrics</button>
      <ContainerTools key={JSON.stringify([row.runtime?.server, row.runtime?.engine, row.id, row.state, row.started])}
        row={row} busy={busy}/>
    </div>
    <div className="port-cards" role="group" aria-label="Published ports">
      {row.ports.map((p,i) => {
        const open = active && !isRemote(row.runtime) && healthPort(p);
        return <div className="port-mapping" key={i}>
          <button disabled={!open || busy} title={open ? "Test this port here" : undefined} aria-label={"Test port " + p.host} onClick={() => test(p.host)}>
            <span><small>Host</small><b>{p.host}</b></span><i/><Icon name="arrow" size={16}/>
            <span><small>Container</small><b>{p.target.replace("/tcp", "")}</b></span>
          </button>
          <div><small>Bound to {p.ip || "all interfaces"}{isRemote(row.runtime) && " on the remote host"}</small></div>
        </div>;
      })}
      {!row.ports.length && <p>No published ports</p>}
    </div>
    <section><h3>Configuration</h3><dl>
      <dt>Runtime</dt><dd>{row.runtime?.label ?? "Local Docker"}</dd>
      {row.compose_project && <><dt>Project</dt><dd>{row.compose_project}</dd></>}
      {row.compose_service && <><dt>Service</dt><dd>{row.compose_service}</dd></>}
      <dt>Image</dt><dd><button aria-label="Copy image name" title="Copy image name" onClick={() => copy(row.image, "Image name")}>{row.image}<Icon name="copy" size={12}/></button></dd>
      <dt>Container ID</dt><dd><button aria-label="Copy full ID" title={row.id} onClick={() => copy(row.id, "ID")}>{row.id.slice(0,12)}<Icon name="copy" size={12}/></button></dd>
      <dt>Created</dt><dd><Timestamp value={row.created}/></dd>
      <dt>Last start</dt><dd>{started ? <Timestamp value={row.started!}/> : "Not started"}</dd>
    </dl></section>
    <section><h3>Network and storage</h3><dl>
      <dt>Networks</dt><dd>{row.networks.join(", ") || "None"}</dd>
      <dt>Mounts</dt><dd>{row.mounts.join(", ") || "None"}</dd>
    </dl></section>
    <details><summary>Limits and restart policy<Icon name="chevron" size={14}/></summary><dl>
      <dt>CPU limit</dt><dd>{row.limits?.cpu ? row.limits.cpu / 1000 + " cores" : "Unlimited"}</dd>
      <dt>Memory limit</dt><dd>{row.limits?.memory ? row.limits.memory + " MiB" : "Unlimited"}</dd>
      <dt>CPU affinity</dt><dd>{row.limits?.affinity??"All available"}</dd>
      <dt>PID limit</dt><dd>{row.limits?.pids??"Engine default"}</dd>
      <dt>RAM + swap</dt><dd>{row.limits?.swap ? row.limits.swap+" MiB":"Engine default"}</dd>
      <dt>Restart policy</dt><dd>{row.limits?.restart ?? "no"}</dd>
      {row.restarts != null && <><dt>Restarts</dt><dd>{row.restarts}</dd></>}
    </dl></details>
    {children}
    <div className="detail-lifecycle">
      {active ? <>
        <button className="btn" disabled={busy} onClick={() => show("restart")}>Restart</button>
        <button className="btn danger" disabled={busy} onClick={() => show("stop")}>Stop</button>
      </> : row.state === "paused" ? <button className="btn primary" disabled={busy} onClick={() => show("resume")}>Resume</button> : <>
        <button className="btn primary" disabled={busy || !["created","exited"].includes(row.state)} onClick={() => show("start")}>Start</button>
        <button className="btn danger" disabled={busy || !removable(row)} onClick={() => show("remove")}>Remove</button>
      </>}
    </div>
  </div>;
}

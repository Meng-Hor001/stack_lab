import { ContainerTools } from "./ContainerTools";
import { healthPort, type Action, type Container } from "../inventory";
import { Icon } from "./Icon";
import { Status } from "./Status";

type Props = {
  row: Container;
  busy: boolean;
  focus: () => void;
  openPort?: (port:string) => void;
  show: (action: Action | "resume") => void;
  tell: (message: string) => void;
  fail: (message: string) => void;
};

function Timestamp({ value }: {value: string}) {
  const date = new Date(value);
  return <time title={value}>{Number.isNaN(date.valueOf()) ? value :
    date.toLocaleString(undefined, {dateStyle:"medium", timeStyle:"short"})}</time>;
}

export function ContainerDetails({ row, busy, focus, show, tell, fail, openPort }: Props) {
  const active = row.state === "running";
  async function copy(value: string, label: string) {
    try { await navigator.clipboard.writeText(value); tell(label + " copied."); }
    catch { fail("Clipboard unavailable."); }
  }
  return <div className="container-details">
    <div className="container-identity">
      <span className="container-glyph" data-running={active}><Icon name="cube" size={24}/></span>
      <div className="min-w-0">
        <h2 title={row.name}>{row.name}</h2>
        <span><Status state={row.state}/>{row.health}</span>
      </div>
    </div>
    {row.startup_issue && <p role="alert" className="text-danger">{row.startup_issue}</p>}
    <div className="detail-tools">
      <button disabled={busy} onClick={focus}><Icon name="logs" size={16}/>View logs</button>
      <ContainerTools key={JSON.stringify([row.runtime?.server, row.runtime?.engine, row.id, row.state, row.started])}
        row={row} busy={busy}/>
    </div>
    <h3>Configuration</h3>
    <dl>
      {row.runtime && <><dt>Runtime</dt><dd>{row.runtime.label}</dd></>}
      {row.compose_project && <><dt>Project</dt><dd>{row.compose_project}</dd></>}
      {row.compose_service && <><dt>Service</dt><dd>{row.compose_service}</dd></>}
      <dt>Image</dt><dd>{row.image}
        <button className="plain" aria-label="Copy image name" title="Copy image name" onClick={() => copy(row.image, "Image name")}>
          <img alt="" src="/icons/copy.svg"/>
        </button>
      </dd>
      <dt>Container ID</dt><dd title={row.id}>{row.id.slice(0,12)}
        <button className="plain" aria-label="Copy full ID" title="Copy full ID" onClick={() => copy(row.id, "ID")}>
          <img alt="" src="/icons/copy.svg"/>
        </button>
      </dd>
      <dt>Created</dt><dd><Timestamp value={row.created}/></dd>
      {row.started && !row.started.startsWith("0001") && <><dt>Last start</dt><dd><Timestamp value={row.started}/></dd></>}
      <dt>CPU limit</dt><dd>{row.limits?.cpu ? row.limits.cpu / 1000 + " cores" : "Unlimited"}</dd>
      <dt>Memory limit</dt><dd>{row.limits?.memory ? row.limits.memory + " MiB" : "Unlimited"}</dd>
      <dt>CPU affinity</dt><dd>{row.limits?.affinity??"All available"}</dd>
      <dt>PID limit</dt><dd>{row.limits?.pids??"Engine default"}</dd>
      <dt>RAM + swap</dt><dd>{row.limits?.swap ? row.limits.swap+" MiB":"Engine default"}</dd>
      <dt>Restart policy</dt><dd>{row.limits?.restart ?? "no"}</dd>
      {row.restarts != null && <><dt>Restarts</dt><dd>{row.restarts}</dd></>}
    </dl>
    <h3>Network and storage</h3>
    <dl>
      <dt>Networks</dt><dd>{row.networks.join(", ") || "None"}</dd>
      <dt>Mounts</dt><dd>{row.mounts.join(", ") || "None"}</dd>
    </dl>
    <h3>Published ports</h3>
    {row.ports.map((p,i) => <div className="port-mapping" key={i}>
      <div><small>Host</small><code>{p.host}</code></div>
      <img alt="to" src="/icons/arrow.svg"/>
      <div><small>Container</small><code>{p.target}</code></div>
      <span>Bound to {p.ip || "all interfaces"}</span>
      {active && healthPort(p) && openPort && <button className="plain port-request" disabled={busy}
        aria-label={"Open port " + p.host + " in API client"} onClick={() => openPort(p.host)}>
        <Icon name="api" size={16}/>Open in API client
      </button>}
    </div>)}
    {!row.ports.length && <p>No published ports</p>}
    <div className="detail-lifecycle">
      {active && <button disabled={busy} onClick={() => show("restart")}><Icon name="refresh" size={15}/>Restart</button>}
      {row.state==="paused" ? <button className="primary" disabled={busy} onClick={()=>show("resume")}>Resume</button> : <button disabled={busy || (!active && !["created","exited"].includes(row.state))}
        className={active ? "text-danger" : "primary"} onClick={() => show(active ? "stop" : "start")}>
        {active ? "Stop" : "Start"}
      </button>}
    </div>
  </div>;
}

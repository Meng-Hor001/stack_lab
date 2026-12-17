import type { Action, Container } from "../inventory";
import { healthPort } from "../domain/containers";
import { Status } from "./Status";

type Props = {
  row: Container;
  busy: boolean;
  focus: (next: { host: string; logs: boolean }) => void;
  show: (action: Action) => void;
  tell: (message: string) => void;
  fail: (message: string) => void;
};

export function ContainerDetails({ row, busy, focus, show, tell, fail }: Props) {
  const active = row.state === "running";
  return (
    <div className="text-soft text-base px-5 py-3 wrap-anywhere max-[961px]:p-3 [&_p]:mx-0 [&_dd]:text-ink">
      <h1 className="text-ink truncate" title={row.name}>{row.name}</h1>
      <div className="my-1.5 flex items-center gap-7">
        <Status state={row.state} />
        {row.health}
      </div>
      <dl className="mb-3 grid grid-cols-[112px_minmax(0,1fr)] gap-y-2 border-b border-edge pt-1.5 pb-2.5">
        {row.runtime && <><dt>Runtime</dt><dd>{row.runtime.label}</dd></>}
        {row.compose_project && <><dt>Project</dt><dd>{row.compose_project}</dd></>}
        {row.compose_service && <><dt>Service</dt><dd>{row.compose_service}</dd></>}
        <dt>Image</dt>
        <dd>{row.image}</dd>
        <dt>Container ID</dt>
        <dd title={row.id}>
          {row.id.slice(0, 12)}{" "}
          <button
            className="plain inline-flex h-[19px] align-middle"
            aria-label="Copy full ID"
            onClick={() =>
              navigator.clipboard.writeText(row.id).then(
                () => tell("ID copied."),
                () => fail("Clipboard unavailable."),
              )
            }
          >
            <img alt="" src="/icons/copy.svg" />
          </button>
        </dd>
        <dt>Network</dt>
        <dd>{row.networks.join(", ") || "None"}</dd>
        <dt>Mounts</dt>
        <dd>{row.mounts.join(", ") || "None"}</dd>
      </dl>
      Published port
      {row.ports.map((p, i) => (
        <div key={i}>
          <button
            className="mt-1 mb-2 h-[38px] w-full justify-start gap-1 px-2 bg-field [&_code]:text-ink [&_u]:font-mono"
            disabled={busy || !active || !healthPort(p)}
            onClick={() => focus({ host: p.host, logs: false })}
          >
            Host <u>{p.host}</u>
            <img alt="" src="/icons/arrow.svg" />
            Container <code>{p.target}</code>
            <img alt="" src="/icons/external.svg" />
          </button>
          <code>Bound to {p.ip || "all interfaces"}</code>
        </div>
      ))}
      {!row.ports.length && <p>No published ports</p>}
      <div className="actions flex-wrap [&_button:not(.text-danger)]:text-ink">
        <button
          disabled={busy || !active || !row.ports.some(healthPort)}
          onClick={() =>
            focus({
              host: row.ports.find(healthPort)!
                .host,
              logs: false,
            })
          }
        >
          Health check
        </button>
        <button disabled={busy} onClick={() => focus({ host: "", logs: true })}>
          View logs
        </button>
        {active && (
          <button disabled={busy} onClick={() => show("restart")}>
            Restart
          </button>
        )}
        <button
          disabled={
            busy ||
            (!active && !["created", "exited"].includes(row.state))
          }
          className={active ? "text-danger" : ""}
          onClick={() => show(active ? "stop" : "start")}
        >
          {active ? "Stop" : "Start"}
        </button>
      </div>
    </div>
  );
}

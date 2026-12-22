import { useEffect, useState, type CSSProperties } from "react";
import { engineResources, setEngineResources, type EngineLimits, type EngineResources as Resources } from "../inventory";
import { commandError } from "../ipc/errors";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";

const gigabytes = (megabytes: number) => +(megabytes / 1024).toFixed(1) + " GB";

const most = (current: Resources) => Math.max(1, Math.floor(current.host_memory / 1024));
/** The choice sent to the engine. Rounding never exceeds what this computer has. */
export const chosen = (current: Resources, draft: Partial<EngineLimits>): EngineLimits => ({
  memory: draft.memory ?? Math.min(most(current), Math.max(1, Math.round(current.memory / 1024))),
  cpus: draft.cpus ?? current.cpus,
});

function Limit({ name, value, text, max, ends, disabled, change }: {
  name: string; value: number; text: string; max: number; ends: [string, string]; disabled: boolean; change: (value: number) => void;
}) {
  const part = max > 1 ? (value - 1) / (max - 1) : 1;
  return <label className="limit">
    <span className="limit-head"><b>{name}</b><output>{text}</output></span>
    <input type="range" min={1} max={max} step={1} value={value} disabled={disabled} aria-label={name} aria-valuetext={text}
      style={{ "--part": part } as CSSProperties} onChange={event => change(Number(event.target.value))}/>
    <span className="limit-ends"><small>{ends[0]}</small><small>{ends[1]}</small></span>
  </label>;
}

/** The sliders and footer. A value stays as the engine reports it until its slider moves. */
export function ResourceLimits({ current, draft, busy, edit, apply }: {
  current: Resources; draft: Partial<EngineLimits>; busy: boolean; edit: (draft: Partial<EngineLimits>) => void; apply: () => void;
}) {
  const { memory, cpus } = chosen(current, draft);
  const changed = Object.keys(draft).length > 0;
  // On Linux the highest position removes the limit.
  const open = (value: number, max: number, text: string) => current.live && value >= max ? "No limit" : text;
  return <>
    {current.live && <div className="banner"><Icon name="info" size={18}/>
      <div><strong>Shared by all Podman containers</strong>These limits also cover containers you start with podman yourself. The highest setting means no limit.</div></div>}
    {current.shared && <div className="banner banner-amber"><Icon name="info" size={18}/>
      <div><strong>Shared by everything in WSL 2</strong>Windows applies these limits to all WSL environments, including Ubuntu and Docker Desktop. StackLab saves them in .wslconfig and keeps your other settings.</div></div>}
    <div className="limits">
      <div className="limits-body">
        <Limit name="Memory limit" value={memory} max={most(current)} disabled={busy} ends={["1 GB", current.live ? "No limit" : most(current) + " GB"]}
          text={open(memory, most(current), draft.memory === undefined ? gigabytes(current.memory) : draft.memory + " GB")} change={value => edit({ ...draft, memory: value })}/>
        <Limit name="CPU limit" value={cpus} max={current.host_cpus} disabled={busy} ends={["1", current.live ? "No limit" : String(current.host_cpus)]}
          text={open(cpus, current.host_cpus, String(cpus))} change={value => edit({ ...draft, cpus: value })}/>
      </div>
      <div className="limits-foot">
        <p role="status">{!changed ? current.running ? "These limits are in use." : "These limits apply when the engine starts."
          : current.live ? "The new limits apply right away. Running containers keep running." : current.shared ? "Restart WSL to use the new limits." : current.running ? "Restart the engine to use the new limits." : "The new limits apply when the engine starts."}</p>
        <button className="btn" disabled={!changed || busy} onClick={() => edit({})}>Reset</button>
        <button className="btn primary" disabled={!changed || busy} onClick={apply}>{!current.live && (current.running || current.shared) ? "Apply and restart" : "Apply"}</button>
      </div>
    </div>
  </>;
}

export function EngineResources({ changed }: { changed?: () => void }) {
  const [current, show] = useState<Resources | null>();
  const [draft, edit] = useState<Partial<EngineLimits>>({});
  const [asking, ask] = useState(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  async function load() {
    fail("");
    try { show(await engineResources()); }
    catch (reason) { fail(commandError(reason).message); }
  }
  useEffect(() => { void load(); }, []);
  if (!current) return error
    ? <div className="banner banner-danger w-full" role="alert"><Icon name="info" size={16}/><div>{error}</div><button className="btn small" onClick={() => void load()}>Check again</button></div>
    : <p role="status">{current === null ? "Set up StackLab Engine in Engine Center to change its limits." : "Checking the engine limits…"}</p>;
  const next = chosen(current, draft);
  async function save() {
    wait(true);
    fail("");
    try {
      await setEngineResources(next);
      edit({});
      ask(false);
      await load();
    } catch (reason) {
      fail(commandError(reason).message);
    } finally {
      wait(false);
      changed?.();
    }
  }
  const none = (limited: boolean, text: string) => current.live && !limited ? "No limit" : text;
  const was = none(Math.floor(current.memory / 1024) < most(current), gigabytes(current.memory)), will = none(next.memory < most(current), next.memory + " GB");
  const cpusWere = none(current.cpus < current.host_cpus, String(current.cpus)), cpusWill = none(next.cpus < current.host_cpus, String(next.cpus));
  const restart = !current.live && (current.running || current.shared);
  return <>
    <ResourceLimits current={current} draft={draft} busy={busy} edit={edit} apply={() => { fail(""); ask(true); }}/>
    {error && !asking && <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/>{error}</div>}
    <ConfirmDialog open={asking} danger={current.shared} error={error} pending={busy ? restart ? "Restarting…" : "Applying…" : undefined}
      title={current.shared ? "Restart WSL" : restart ? "Restart StackLab Engine" : "Change engine limits"}
      description={current.shared ? "This stops every WSL environment, including Ubuntu and Docker Desktop. Save your work in them first."
        : current.live ? "Applies right away to all Podman containers. A container that needs more memory than the new limit can be stopped by the system."
        : current.running ? "This interrupts its running containers. Stored data is retained." : "The new limits apply the next time the engine starts."}
      facts={[["Memory limit", was === will ? was : was + " → " + will], ["CPU limit", cpusWere === cpusWill ? cpusWill : cpusWere + " → " + cpusWill]]}
      confirm={restart ? "Apply and restart" : "Apply"} onClose={() => { ask(false); fail(""); }} onConfirm={() => void save()}/>
  </>;
}

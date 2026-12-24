import { useEffect, useState } from "react";
import { engineResources, setEngineResources, type EngineLimits, type EngineResources as Resources } from "../inventory";
import { commandError } from "../ipc/errors";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";

/** What the engine's containers use at this moment. CPU is in cores. */
export type EngineUse = { memory: number; cpu: number };
type Name = "Light" | "Balanced" | "Heavy";
/** Unsaved amounts. `custom` keeps the steppers open even when they match a preset. */
export type LimitDraft = Partial<EngineLimits> & { custom?: boolean };

const gigabytes = (megabytes: number) => +(megabytes / 1024).toFixed(1) + " GB";
const cores = (count: number) => count + (count === 1 ? " core" : " cores");
const most = (current: Resources) => Math.max(1, Math.floor(current.host_memory / 1024));

/** The choice sent to the engine. Rounding never exceeds what this computer has. */
export const chosen = (current: Resources, draft: LimitDraft): EngineLimits => ({
  memory: draft.memory ?? Math.min(most(current), Math.max(1, Math.round(current.memory / 1024))),
  cpus: draft.cpus ?? current.cpus,
});

const about: Record<Name, string> = {
  Light: "A few small services. Leaves the most for other apps.",
  Balanced: "Right for most projects with a database.",
  Heavy: "Many services or big builds. Other apps may slow down.",
};

/** A quarter, half and three quarters of this computer. Memory reported just under 16 GB counts as 16. */
export function presets(current: Resources): [Name, EngineLimits][] {
  const installed = 2 * Math.ceil(current.host_memory / 2048);
  const part = (share: number): EngineLimits => ({
    memory: Math.min(most(current), Math.max(1, Math.round(installed * share))),
    cpus: Math.max(1, Math.round(current.host_cpus * share)),
  });
  return [["Light", part(.25)], ["Balanced", part(.5)], ["Heavy", part(.75)]];
}

const nameOf = (current: Resources, { memory, cpus }: EngineLimits) =>
  presets(current).find(([, limits]) => limits.memory === memory && limits.cpus === cpus)?.[0];

function Stepper({ name, hint, value, text, max, disabled, change }: {
  name: string; hint: string; value: number; text: string; max: number; disabled: boolean; change: (value: number) => void;
}) {
  return <div className="limit-step">
    <div><b>{name}</b><small>{hint}</small></div>
    <div className="stepper" role="group" aria-label={name}>
      <button type="button" aria-label={"Less " + name} disabled={disabled || value <= 1} onClick={() => change(value - 1)}><Icon name="minus" size={16}/></button>
      <output aria-live="polite">{text}</output>
      <button type="button" aria-label={"More " + name} disabled={disabled || value >= max} onClick={() => change(value + 1)}><Icon name="plus" size={16}/></button>
    </div>
  </div>;
}

function Bar({ name, total, used, limit, host, amber, texts }: {
  name: string; total: string; used?: number; limit: number; host: number; amber: boolean; texts: { used: string; limit: string; left: string };
}) {
  const share = (value: number) => Math.min(100, Math.max(0, 100 * value / host)) + "%";
  return <div className="limit-bar">
    <div><b>{name}</b><small>{total} in this computer</small></div>
    <div className="limit-track" aria-hidden="true">
      {!!used && <i data-part="used" style={{ width: share(used) }}/>}
      <i data-part={amber ? "amber" : "limit"} style={{ width: share(limit - (used ?? 0)) }}/><i data-part="left"/></div>
    <p><span data-part="used">In use now <b>{texts.used}</b></span>
      <span data-part={amber ? "amber" : "limit"}>StackLab can use up to <b>{texts.limit}</b></span>
      <span data-part="left">Always left for other apps <b>{texts.left}</b></span></p>
  </div>;
}

/** The preset cards, custom amounts and what they leave for other apps. */
export function ResourceLimits({ current, draft, busy, use, edit, apply }: {
  current: Resources; draft: LimitDraft; busy: boolean; use?: EngineUse; edit: (draft: LimitDraft) => void; apply: () => void;
}) {
  const next = chosen(current, draft);
  const { memory, cpus } = next;
  const changed = draft.memory !== undefined || draft.cpus !== undefined;
  const was = nameOf(current, chosen(current, {}));
  // A limit that is not a whole number of gigabytes was set outside these presets.
  const active = Math.abs(chosen(current, {}).memory * 1024 - current.memory) < 64 ? was : undefined;
  const picked = draft.custom ? undefined : changed ? nameOf(current, next) : active;
  const custom = !picked;
  const options = presets(current);
  const heavy = options[2][1].memory;
  // On Linux the highest amount removes the limit.
  const openMemory = current.live && memory >= most(current), openCpu = current.live && cpus >= current.host_cpus;
  const memoryMb = draft.memory === undefined ? current.memory : draft.memory * 1024;
  const left = Math.max(0, current.host_memory - memoryMb);
  const tight = changed && memory > heavy && left < 4096;
  const memoryText = openMemory ? "No limit" : gigabytes(memoryMb), cpuText = openCpu ? "No limit" : cores(cpus);
  const restart = !current.live && (current.running || current.shared);
  return <>
    <div className="limits">
      <header><h2>How much of your computer can StackLab use?</h2><p>This is a maximum. StackLab only takes what your containers need.</p></header>
      {current.live && <div className="banner"><Icon name="info" size={18}/>
        <div><strong>Shared by all Podman containers</strong>These limits also cover containers you start with podman yourself. The highest amount means no limit.</div></div>}
      {current.shared && <div className="banner banner-amber"><Icon name="info" size={18}/>
        <div><strong>Shared by everything in WSL 2</strong>Windows applies these limits to all WSL environments, including Ubuntu and Docker Desktop. StackLab saves them in .wslconfig and keeps your other settings.</div></div>}
      <div className="limit-cards" role="radiogroup" aria-label="Engine limits">
        {options.map(([name, limits]) => <button key={name} type="button" role="radio" aria-checked={picked === name} disabled={busy}
          onClick={() => edit(active === name ? {} : limits)}>
          <span><i className="radio"/><b>{name}</b><small data-tone={name === "Balanced" ? "mint" : undefined}>{active === name ? "In use now" : name === "Balanced" ? "Recommended" : ""}</small></span>
          <span>{about[name]}</span>
          <strong>{limits.memory} GB memory<br/>{limits.cpus} CPU {limits.cpus === 1 ? "core" : "cores"}</strong>
        </button>)}
        <div className="limit-custom" data-open={custom}>
          <button type="button" role="radio" aria-checked={custom} disabled={busy} onClick={() => edit({ ...draft, custom: true })}>
            <i className="radio"/><b>Custom</b><small>{!active && !changed ? "In use now" : "Choose your own amounts"}</small></button>
          {custom && <>
            <Stepper name="Memory" hint={"Your computer has " + gigabytes(current.host_memory)} value={memory} max={most(current)} disabled={busy}
              text={memoryText} change={value => edit({ ...draft, memory: value, custom: true })}/>
            <Stepper name="CPU cores" hint={"Your computer has " + cores(current.host_cpus)} value={cpus} max={current.host_cpus} disabled={busy}
              text={cpuText} change={value => edit({ ...draft, cpus: value, custom: true })}/>
          </>}
        </div>
      </div>
      {tight && <div className="banner banner-amber limit-warning" role="status"><Icon name="info" size={18}/>
        <div>{openMemory ? "Containers could take all of your memory." : "Only " + gigabytes(left) + " would be left for other apps."} Your computer may freeze. We suggest {heavy} GB or less.</div>
        <button className="btn" disabled={busy} onClick={() => edit({ ...draft, memory: heavy })}>Use {heavy} GB</button></div>}
      <div className="limit-bars">
        <Bar name="Memory" total={gigabytes(current.host_memory)} used={use && use.memory / 1048576} limit={openMemory ? current.host_memory : memoryMb} host={current.host_memory} amber={tight}
          texts={{ used: use ? gigabytes(use.memory / 1048576) : "–", limit: memoryText, left: openMemory ? "None" : gigabytes(left) }}/>
        <Bar name="CPU" total={cores(current.host_cpus)} used={use?.cpu} limit={cpus} host={current.host_cpus} amber={false}
          texts={{ used: !use ? "–" : use.cpu < 1 ? "Less than 1 core" : cores(+use.cpu.toFixed(1)), limit: cpuText, left: cpus >= current.host_cpus ? "None" : cores(current.host_cpus - cpus) }}/>
      </div>
    </div>
    {changed && <div className="settings-save">
      <p role="status"><b>Change from {active ?? "Custom"} to {picked ?? "Custom"}?</b>
        {current.live ? "Your containers keep running" : current.shared ? "Restarts WSL and everything running in it" : current.running ? "Restarts the engine and stops its containers" : "Applies when the engine starts"}</p>
      <button className="btn" disabled={busy} onClick={() => edit({})}>Cancel</button>
      <button className="btn primary" disabled={busy} onClick={apply}>{busy ? "Saving…" : restart ? "Save and restart" : "Save"}</button>
    </div>}
  </>;
}

export function EngineResources({ changed, use }: { changed?: () => void; use?: EngineUse }) {
  const [current, show] = useState<Resources | null>();
  const [draft, edit] = useState<LimitDraft>({});
  const [asking, ask] = useState(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  async function load() {
    fail("");
    try { show(await engineResources()); }
    catch (reason) { fail(commandError(reason).message); }
  }
  useEffect(() => { void load(); }, []);
  if (!current) return <div className="limits">{error
    ? <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/><div>{error}</div><button className="btn small" onClick={() => void load()}>Check again</button></div>
    : <p role="status">{current === null ? "Set up StackLab Engine in Engine Center to change its limits." : "Checking the engine limits…"}</p>}</div>;
  const next = chosen(current, draft);
  const restart = !current.live && (current.running || current.shared);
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
  // Lowering a live limit can stop a container that already uses more, so it is confirmed too.
  const risky = restart || !!use && next.memory * 1024 < use.memory / 1048576;
  const none = (limited: boolean, text: string) => current.live && !limited ? "No limit" : text;
  const was = none(Math.floor(current.memory / 1024) < most(current), gigabytes(current.memory)), will = none(next.memory < most(current), next.memory + " GB");
  const cpusWere = none(current.cpus < current.host_cpus, String(current.cpus)), cpusWill = none(next.cpus < current.host_cpus, String(next.cpus));
  return <>
    <ResourceLimits current={current} draft={draft} busy={busy} use={use} edit={edit} apply={() => { fail(""); if (risky) ask(true); else void save(); }}/>
    {error && !asking && <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/>{error}</div>}
    <ConfirmDialog open={asking} danger={current.shared} error={error} pending={busy ? restart ? "Restarting…" : "Applying…" : undefined}
      title={current.shared ? "Restart WSL" : restart ? "Restart StackLab Engine" : "Change engine limits"}
      description={current.shared ? "This stops every WSL environment, including Ubuntu and Docker Desktop. Save your work in them first."
        : restart ? "This interrupts its running containers. Stored data is retained."
        : "Your containers already use more memory than the new limit. The system can stop some of them."}
      facts={[["Memory limit", was === will ? was : was + " → " + will], ["CPU limit", cpusWere === cpusWill ? cpusWill : cpusWere + " → " + cpusWill]]}
      confirm={restart ? "Apply and restart" : "Apply"} onClose={() => { ask(false); fail(""); }} onConfirm={() => void save()}/>
  </>;
}

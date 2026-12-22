import { EngineResources } from "../components/EngineResources";
import { LocalHttps } from "../components/LocalHttps";
import { useEffect, useState, type ReactNode } from "react";
import { unified, apiCredentials, demo, desktop, disconnect, dockerDesktop, engine, engines, installed, profiles, remote, selectEngine, switchDemo, type Engine } from "../inventory";
import { commandError } from "../ipc/errors";
import { version } from "../components/About";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import { Toast, type Notice } from "../components/Toast";
import { WorkspacePicker } from "../components/WorkspacePicker";
import { sessionOnly, setSessionOnly } from "../state/credentialMode";
import { useRequestHistory } from "../state/useRequestHistory";
import { useWorkspaces } from "../state/Workspaces";
import { setTheme, themeChoice, type Theme } from "../state/theme";
import type { Session } from "../state/session";
import "./Settings.css";

const themes: [Theme, string][] = [["dark", "Dark"], ["light", "Light"], ["system", "System"]];

type Store = "locked" | "unlocked" | "session" | "checking";
const stores: Record<Store, [string, string]> = {
  checking: ["Checking credential store", "Waiting for the system keyring"],
  locked: ["Credential store locked", "Unlock it to use saved credentials"],
  unlocked: ["Credential store unlocked", "Saved credentials are available to requests"],
  session: ["Session-only credentials", "Credentials clear when StackLab closes"],
};

type Page = "general" | "resources" | "network" | "privacy";
const pages: [Page, string, Parameters<typeof Icon>[0]["name"]][] = [
  ["general", "General", "settings"], ["resources", "Resources", "server"],
  ["network", "Network", "network"], ["privacy", "Privacy and history", "history"],
];

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return <section className="settings-section"><div><h2>{title}</h2><p>{hint}</p></div><div>{children}</div></section>;
}

export function Settings({ header, containers, engineChanged, rows=[] }: { header: Session; containers: number; engineChanged?: () => void; rows?:import("../inventory").Container[] }) {
  const { current } = useWorkspaces();
  const { enabled, entries, workflows, timelines, error, apply } = useRequestHistory(current?.id);
  const [store, setStore] = useState<Store>(sessionOnly() ? "session" : desktop ? "checking" : "locked");
  const [theme, chooseTheme] = useState<Theme>(themeChoice);
  const [problem, report] = useState("");
  const [dialog, open] = useState<"diagnostics" | "history" | null>(null);
  const [notice, notify] = useState<Notice | null>(null);
  const [page, go] = useState<Page>("general");
  const shown = pages.filter(([key]) => key !== "network" || desktop);
  async function unlock() {
    setSessionOnly(false);
    report("");
    if (!desktop) { setStore(demo ? "unlocked" : "locked"); return; }
    if (!current) return;
    setStore("checking");
    try { await apiCredentials(current.id, { kind: "list" }); setStore("unlocked"); }
    catch (reason) { setStore("locked"); report(commandError(reason).message); }
  }
  useEffect(() => { if (desktop && !sessionOnly() && current) void unlock(); }, [current?.id]);
  const label = demo ? "Local Docker" : engines[engine];
  const diagnostics = ["profile=" + label, "engine_status=" + (header.server ? "connected" : "disconnected"),
    "app_version=" + version, "runtimes=" + (header.sources?.length ?? 0), "containers=" + containers].join("\n");
  const [title, detail] = stores[store];
  return <main className="screen">
    <div className="page-head"><h1>Settings</h1></div>
    <div className="settings-layout">
      <nav className="settings-nav" aria-label="Settings sections">
        {shown.map(([key, name, icon]) => <button key={key} aria-current={page === key ? "page" : undefined} onClick={() => go(key)}>
          <Icon name={icon} size={18}/>{name}</button>)}
      </nav>
      <div className="settings-body">
        {page === "general" && <>
          <Section title="Workspace" hint="Collections, environments and history belong to the active workspace.">
            <div className="settings-engine"><WorkspacePicker/>
              {installed && !demo && <button className="btn" onClick={() => switchDemo(true)}>Explore demo</button>}</div>
          </Section>
          <Section title="Appearance" hint="Saved on this device. System follows your desktop setting.">
            <div className="segmented" role="group" aria-label="Theme">
              {themes.map(([key, label]) => <button key={key} aria-pressed={theme === key}
                onClick={() => { setTheme(key); chooseTheme(key); }}>{label}</button>)}
            </div>
          </Section>
        </>}
        {page === "resources" && <>
          <Section title="Engine" hint={unified ? "StackLab Engine also shows the containers of Docker and Podman on this computer." : "The profile StackLab reads containers from."}>
            <div className="settings-engine">
              {unified ? <div className="field">Engine<strong>{engines.native}</strong></div> : <label className="field">Engine profile
                <Select aria-label="Engine profile" value={demo ? "local" : engine} disabled={!desktop}
                  onChange={e => { if (e.target.value !== engine) selectEngine(e.target.value as Engine); }}>
                  {profiles.filter(key => key !== "remote" || engine === key || remote.available()).map(key => <option key={key} value={key}>{engines[key]}</option>)}
                </Select></label>}
              {demo && !installed ? <a className="btn danger" href="?">Disconnect</a> :
                <button className="btn danger" disabled={!installed} onClick={() => demo ? switchDemo(false) : disconnect()}>Disconnect</button>}
            </div>
          </Section>
          {(demo || unified || dockerDesktop && engine === "native") && <Section title="Engine resources" hint="How much of this computer StackLab Engine can use. All its containers share these limits.">
            <EngineResources changed={engineChanged}/>
          </Section>}
        </>}
        {page === "network" && <>
          {desktop && <Section title="Local HTTPS · Experimental" hint="Optional Caddy 2 route on loopback. Direct published ports remain available.">
            <LocalHttps rows={rows} workspace={current?.name ?? "local"}/>
          </Section>}
        </>}
        {page === "privacy" && <>
          <Section title="Privacy and credentials" hint="Credentials and request bodies are redacted from diagnostics.">
            <div className="settings-card">
              <Icon name={store === "unlocked" ? "check" : "info"} size={20} className={store === "unlocked" ? "text-mint" : "text-amber"}/>
              <div role="status"><strong>{title}</strong><small>{problem || detail}</small></div>
              <button className={store === "unlocked" ? "btn" : "btn ghost"} disabled={store === "session"}
                onClick={() => { setSessionOnly(true); setStore("session"); report(""); }}>Use session only</button>
              {store !== "unlocked" && <button className="btn primary" disabled={store === "checking" || (!desktop && !demo)} onClick={() => void unlock()}>Unlock store</button>}
            </div>
            <button className="btn" onClick={() => open("diagnostics")}>Preview diagnostics</button>
          </Section>
          <Section title="Request history" hint="Keep up to 100 requests and 50 workflow reports in this workspace.">
            <div className="settings-card">
              <div><strong>{enabled ? "History enabled" : "History disabled"}</strong>
                <small>{error || `${entries.length} requests · ${workflows.length} reports · ${timelines.length} saved timelines`}</small></div>
              <button className="switch" role="switch" aria-checked={enabled} aria-label="Keep request history" onClick={() => apply({ kind: "enable", enabled: !enabled })}/>
            </div>
            {!!workflows.length && <details><summary>Workflow reports ({workflows.length})</summary>
              {workflows.map(({at,container,engine,report},i)=><details key={i}>
                <summary>{new Date(at*1000).toLocaleString()} · {engine} · {container.slice(0,12)} · {report.passed?"Passed":"Failed"}</summary>
                {report.steps.map(s=><p key={s.index}>{s.index}. HTTP {s.actual} · expected {s.expected} · {s.ms} ms</p>)}
              </details>)}
            </details>}
            <button className="btn danger" disabled={!entries.length && !workflows.length && !timelines.length} onClick={() => open("history")}>Clear history</button>
          </Section>
        </>}
      </div>
    </div>
    <ConfirmDialog open={dialog === "diagnostics"} title="Sanitized diagnostics" description="Review the content before copying it."
      confirm="Copy preview" onClose={() => open(null)} onConfirm={async () => {
        try { await navigator.clipboard.writeText(diagnostics); notify({ title: "Diagnostics copied", detail: "Credentials are never included" }); }
        catch { notify({ title: "Clipboard unavailable", detail: "Select the preview text to copy it", tone: "amber" }); }
        open(null);
      }}><pre className="settings-preview">{diagnostics}</pre></ConfirmDialog>
    <ConfirmDialog open={dialog === "history"} danger title="Clear request history" confirm="Clear history"
      description="Remove sanitized requests, workflow reports and saved lifecycle events. Saved templates stay available." onClose={() => open(null)} onConfirm={() => {
        apply({ kind: "clear" });
        open(null);
        notify({ title: "Request history cleared", detail: "Saved templates are still available" });
      }}/>
    <Toast notice={notice} dismiss={() => notify(null)}/>
  </main>;
}

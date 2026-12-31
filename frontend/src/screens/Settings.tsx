import { showWhatsNew } from "../components/WhatsNew";
import { EngineResources, type EngineUse } from "../components/EngineResources";
import { LocalHttps } from "../components/LocalHttps";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { unified, apiCredentials, demo, desktop, disconnect, dockerDesktop, engine, engines, installed, profiles, remote, selectEngine, startWithComputer, switchDemo, type Engine, keepInTray } from "../inventory";
import { commandError } from "../ipc/errors";
import { ThisComputer, version, visit } from "../components/About";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import { Toast, type Notice } from "../components/Toast";
import { WorkspacePicker } from "../components/WorkspacePicker";
import { sessionOnly, setSessionOnly } from "../state/credentialMode";
import { useRequestHistory } from "../state/useRequestHistory";
import { useWorkspaces } from "../state/Workspaces";
import { setTheme, themeChoice, type Theme } from "../state/theme";
import { firstPages, setCompactRows, setFirstPage, setStartsEngine, setFollowsRedirects, setRestMinutes, restChoices, useFollowsRedirects, useRestMinutes, setKeepsInTray, useKeepsInTray, setNotifiesDesktop, setWatchesContainers, useNotifiesDesktop, useWatchesContainers, useCompactRows, useFirstPage, useStartsEngine, type FirstPage } from "../state/preferences";
import type { Monitoring } from "../state/useMonitoring";
import type { Updates } from "../state/useUpdates";
import type { Session } from "../state/session";
import "./Settings.css";

const themes: [Theme, string][] = [["system", "System"], ["light", "Light"], ["dark", "Dark"]];

type Store = "locked" | "unlocked" | "session" | "checking";
const stores: Record<Store, [string, string]> = {
  checking: ["Checking credential store", "Waiting for the system keyring"],
  locked: ["Credential store locked", "Unlock it to use saved credentials"],
  unlocked: ["Credential store unlocked", "Saved credentials are available to requests"],
  session: ["Session-only credentials", "Credentials clear when StackLab closes"],
};

export type SettingsPage = "general" | "center" | "engine" | "network" | "notifications" | "backups" | "cleanup" | "privacy" | "about";
/** Each page with the settings that search can find on it. */
export const settingsPages: [SettingsPage, string, Parameters<typeof Icon>[0]["name"], string[]][] = [
  ["general", "General", "settings", ["Theme", "Row size", "Start with your computer", "Start StackLab Engine", "Keep running in the tray", "First page", "Active workspace"]],
  ["notifications", "Notifications", "bell", ["Container problems", "Desktop notifications", "CPU alert", "Memory alert", "Background checks"]],
  ["privacy", "Privacy and history", "lock", ["Credentials", "Diagnostics", "Keep request history", "Clear history"]],
  ["center", "Engine Center", "server", ["Start or stop the engine", "Setup checks", "Docker command", ...desktop ? ["Remote Docker"] : []]],
  ["engine", "Engine options", "activity", ["Memory limit", "CPU limit", "Stop StackLab Engine when idle", "Main engine", "Disconnect"]],
  ["network", "Network", "network", ["Local HTTPS", "CA certificate", "Follow redirects"]],
  ...desktop ? [["backups", "Backup Center", "folder", ["Back up a volume", "Back up a container", "Restore a backup", "Backup schedules"]] as [SettingsPage, string, "folder", string[]]] : [],
  ["cleanup", "Disk cleanup", "trash", ["Unused images", "Unused volumes", "Stopped containers", "Build cache"]],
  ["about", "About", "info", ["About StackLab", "Check for updates automatically", "Version", "This computer", "Downloads"]],
];
const menu: [string, SettingsPage[]][] = [["App", ["general", "notifications", "privacy"]], ["Engine", ["center", "engine", "network"]],
  ["Storage", ["backups", "cleanup"]], ["StackLab", ["about"]]];
/** One line under the name of each page. Engine Center, Backup Center and Disk cleanup have a header of their own. */
const summaries: Partial<Record<SettingsPage, string>> = {
  general: "How StackLab looks and starts", notifications: "What StackLab tells you about", privacy: "What StackLab keeps on this computer",
  engine: "Limits, idle time and connection", network: "Redirects and local HTTPS", about: "Version, updates and this computer",
};

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section className="settings-group"><h3>{title}</h3><div>{children}</div></section>;
}
function Row({ title, hint, children }: { title: string; hint?: ReactNode; children?: ReactNode }) {
  return <div className="settings-row"><div><strong>{title}</strong>{hint && <small>{hint}</small>}</div>{children}</div>;
}
function Switch({ label, on, disabled, change }: { label: string; on: boolean; disabled?: boolean; change: (on: boolean) => void }) {
  return <button className="switch" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => change(!on)}/>;
}
/** An alert limit. Any value saved earlier stays in the list. */
function LimitSelect({ label, value, options, change }: { label: string; value: number | null; options: number[]; change: (value: number | null) => void }) {
  const all = value === null || options.includes(value) ? options : [...options, value].sort((a, b) => a - b);
  return <Select aria-label={label} value={value ?? ""} onChange={e => change(e.target.value ? Number(e.target.value) : null)}>
    <option value="">Off</option>{all.map(n => <option key={n} value={n}>{n}%</option>)}</Select>;
}

/** `children` is the open section when it is a tool of its own, such as Disk cleanup. */
export function Settings({ section: page = "general", show: go = () => {}, children, header, containers, engineChanged, rows=[], monitoring, updates, engineSupported = false }: {
  section?: SettingsPage; show?: (section: SettingsPage) => void; children?: ReactNode; header: Session; containers: number; engineChanged?: () => void; rows?: import("../inventory").Container[];
  monitoring?: Pick<Monitoring, "series" | "settings" | "save">; updates?: Updates; engineSupported?: boolean;
}) {
  const { current } = useWorkspaces();
  const { enabled, entries, workflows, timelines, error, apply } = useRequestHistory(current?.id);
  const [store, setStore] = useState<Store>(sessionOnly() ? "session" : desktop ? "checking" : "locked");
  const [theme, chooseTheme] = useState<Theme>(themeChoice);
  const [problem, report] = useState("");
  const [dialog, review] = useState<"diagnostics" | "history" | null>(null);
  const [notice, notify] = useState<Notice | null>(null);
  const [query, search] = useState("");
  const wanted = query.trim().toLowerCase();
  const found = wanted ? settingsPages.flatMap(([key, name, icon, terms]) => [
    ...name.toLowerCase().includes(wanted) ? [{ key, icon, name, term: "" }] : [],
    ...terms.filter(term => term.toLowerCase().includes(wanted)).map(term => ({ key, icon, name, term }))]) : [];
  const main = useRef<HTMLDivElement>(null);
  const [jump, aim] = useState<{ key: SettingsPage; term: string }>();
  /** Opens the page of a search result, then points at the setting on it. */
  function open(result: typeof found[number]) {
    aim({ key: result.key, term: result.term });
    if (page !== result.key) go(result.key);
  }
  useEffect(() => {
    if (!jump?.term || jump.key !== page) return;
    const name = [...main.current?.querySelectorAll("strong, h3") ?? []].find(el => el.textContent === jump.term);
    const row = name?.closest(".settings-row, .settings-block, .settings-group");
    row?.scrollIntoView({ block: "center" });
    row?.animate([{ background: "var(--color-mint-dim)" }, { background: "var(--color-mint-dim)", offset: .6 }, { background: "transparent" }], 1800);
  }, [jump, page]);
  const compact = useCompactRows(), startsEngine = useStartsEngine(), first = useFirstPage(), redirects = useFollowsRedirects(), rest = useRestMinutes(), tray = useKeepsInTray(), watches = useWatchesContainers(), notifies = useNotifiesDesktop();
  const [trayed, setTrayed] = useState<boolean>();
  function keepTray(on: boolean) {
    setKeepsInTray(on);
    void keepInTray(on).then(setTrayed).catch(() => setTrayed(false));
  }
  useEffect(() => { if (desktop) void keepInTray(tray).then(setTrayed).catch(() => setTrayed(false)); }, []);
  const [startup, setStartup] = useState<boolean>();
  const [startupProblem, startupFailed] = useState("");
  async function startWith(enabled: boolean | null) {
    startupFailed("");
    try { setStartup(await startWithComputer(enabled)); }
    catch (reason) { startupFailed(commandError(reason).message); }
  }
  useEffect(() => { if (desktop) void startWith(null); }, []);
  // Usage is only shown once every running container has been read at least once.
  const mine = [...monitoring?.series.values() ?? []].filter(({ live, source }) => live && (demo || source.engine === "native"));
  const use: EngineUse | undefined = mine.length ? mine.reduce((sum, { points }) => {
    const last = points.at(-1);
    return { memory: sum.memory + (last?.memory ?? 0), cpu: sum.cpu + (last?.cpu ?? 0) / 100 };
  }, { memory: 0, cpu: 0 }) : undefined;
  const limited = demo || unified || dockerDesktop && engine === "native";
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
  const linkFailed = (message: string) => notify({ title: "Could not open the page", detail: message, tone: "danger" });
  const [title, detail] = stores[store];
  return <main className="screen">
    <div className="settings-layout">
      <nav className="settings-nav" aria-label="Settings sections">
        <h1>Settings</h1>
        <label className="search-field"><Icon name="search" size={16}/><input type="search" aria-label="Search settings" placeholder="Search settings" value={query}
          onChange={e => search(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && found[0]) open(found[0]); }}/></label>
        {wanted ? found.map(result => <button key={result.key + result.term} onClick={() => open(result)}>
          <Icon name={result.icon} size={18}/><span>{result.term || result.name}{result.term && <small>{result.name}</small>}</span></button>) :
          menu.map(([title, keys]) => <div key={title} role="group" aria-label={title}><h2>{title}</h2>
            {settingsPages.filter(([key]) => keys.includes(key)).map(([key, name, icon]) => <button key={key} aria-label={name} title={name} aria-current={page === key ? "page" : undefined} onClick={() => go(key)}>
              <Icon name={icon} size={18}/><span>{name}</span></button>)}</div>)}
        {!!wanted && !found.length && <p role="status">No matching settings</p>}
      </nav>
      <div className="settings-main" ref={main}>
      {children ?? <section className="settings-tool" aria-label={settingsPages.find(([key]) => key === page)?.[1]}>
        <div className="page-head"><h2>{settingsPages.find(([key]) => key === page)?.[1]}</h2><small>{summaries[page]}</small><div className="spacer"/>
          {page === "general" && <small className="settings-saved">Changes save automatically</small>}</div>
        <div className="settings-body" key={page}>
        {page === "general" && <>
          <Group title="Look">
            <div className="settings-block"><strong>Theme</strong>
              <div className="theme-cards" role="group" aria-label="Theme">{themes.map(([key, label]) => <button key={key} aria-pressed={theme === key}
                onClick={() => { setTheme(key); chooseTheme(key); }}>
                <span aria-hidden="true">{(key === "system" ? ["light", "dark"] : [key]).map(look => <i key={look} data-look={look}><b/><em/><em/><em/></i>)}</span>{label}</button>)}</div></div>
            <Row title="Row size" hint="How much space each row in a list takes."><div className="segmented" role="group" aria-label="Row size">
              <button aria-pressed={!compact} onClick={() => setCompactRows(false)}>Comfortable</button>
              <button aria-pressed={compact} onClick={() => setCompactRows(true)}>Compact</button></div></Row>
          </Group>
          <Group title="When StackLab opens">
            <Row title="Start with your computer" hint={startupProblem || (desktop ? "Opens minimized, so alerts can run." : "Needs the desktop app.")}>
              <Switch label="Start with your computer" on={!!startup} disabled={!desktop || startup === undefined} change={on => void startWith(on)}/></Row>
            <Row title="Start StackLab Engine" hint={engineSupported ? "Containers are ready without another click." : "This engine starts outside StackLab."}>
              <Switch label="Start StackLab Engine" on={startsEngine} disabled={!engineSupported} change={setStartsEngine}/></Row>
            <Row title="Keep running in the tray" hint={!desktop ? "Needs the desktop app." : trayed === false ? "This desktop shows no system tray, so closing the window quits StackLab." : "Closing the window hides it. Open or quit StackLab from the tray icon."}>
              <Switch label="Keep running in the tray" on={tray && !!trayed} disabled={!trayed} change={keepTray}/></Row>
            <Row title="First page" hint="The page you see when StackLab opens."><Select aria-label="First page" value={first} onChange={e => setFirstPage(e.target.value as FirstPage)}>
              {firstPages.map(name => <option key={name}>{name}</option>)}</Select></Row>
          </Group>
          <Group title="Workspace">
            <Row title="Active workspace" hint="Collections, environments and history belong to it."><WorkspacePicker/></Row>
            {installed && !demo && <Row title="Demo" hint="Try StackLab with sample containers."><button className="btn" onClick={() => switchDemo(true)}>Explore demo</button></Row>}
          </Group>
        </>}
        {page === "engine" && <>
          {limited && <EngineResources changed={engineChanged} use={use}/>}
          {desktop && engineSupported && <Group title="Save memory">
            <Row title="Stop StackLab Engine when idle" hint="Stops it when no container has run for this long and you are not using StackLab. Start it again from the sidebar. This also ends a build or download you started in a terminal.">
              <Select aria-label="Stop StackLab Engine when idle" value={String(rest)} onChange={e => setRestMinutes(Number(e.target.value))}>
                {restChoices.map(minutes => <option key={minutes} value={String(minutes)}>{minutes ? "After " + minutes + " minutes" : "Never"}</option>)}</Select></Row>
          </Group>}
          <Group title="Connection">
            <Row title={unified ? "Engine" : "Main engine"} hint={unified ? "Containers of Docker, Docker Desktop and Podman on this computer are shown too." : "StackLab tells you when this engine is unavailable. Containers of the other running engines are shown too."}>
              {unified ? <span>{engines.native}</span> : <Select aria-label="Main engine" value={demo ? "local" : engine} disabled={!desktop}
                onChange={e => { if (e.target.value !== engine) selectEngine(e.target.value as Engine); }}>
                {profiles.filter(key => key !== "remote" || engine === key || remote.available()).map(key => <option key={key} value={key}>{engines[key]}</option>)}
              </Select>}</Row>
            <Row title="Disconnect" hint="Containers keep running. You can connect again at any time.">
              {demo && !installed ? <a className="btn danger" href="?">Disconnect</a> :
                <button className="btn danger" disabled={!installed} onClick={() => demo ? switchDemo(false) : disconnect()}>Disconnect</button>}</Row>
          </Group>
        </>}
        {page === "network" && <><Group title="TestLab">
          <Row title="Follow redirects" hint="Opens the new address when a server answers with a redirect. Credentials are never sent to another server.">
            <Switch label="Follow redirects" on={redirects} change={setFollowsRedirects}/></Row>
        </Group><Group title="Local HTTPS (experimental)">
          <div className="settings-block"><p>Opens a container at an https address on this computer. Needs Caddy 2. Published ports keep working.</p>
            {desktop ? <LocalHttps rows={rows} workspace={current?.name ?? "local"}/> : <p>Needs the desktop app.</p>}</div>
        </Group></>}
        {page === "notifications" && monitoring && <><Group title="Alerts">
          <Row title="Container problems" hint={desktop ? "Tells you when a container fails, keeps restarting or becomes unhealthy. Containers you stop stay quiet." : "Needs the desktop app."}>
            <Switch label="Container problems" on={watches && desktop} disabled={!desktop} change={setWatchesContainers}/></Row>
          <Row title="Desktop notifications" hint={desktop ? "Also shows alerts on your desktop when StackLab is hidden or behind another window." : "Needs the desktop app."}>
            <Switch label="Desktop notifications" on={notifies && desktop} disabled={!desktop} change={setNotifiesDesktop}/></Row>
        </Group>
        <Group title="CPU and memory">
          <Row title="CPU alert" hint="Shows a notice when a container stays above this. 100% is one full core.">
            <LimitSelect label="CPU alert" value={monitoring.settings.cpu} options={[50, 80, 100, 200, 400]} change={cpu => monitoring.save({ ...monitoring.settings, cpu })}/></Row>
          <Row title="Memory alert" hint="Part of the container's own memory limit.">
            <LimitSelect label="Memory alert" value={monitoring.settings.memory} options={[70, 80, 90, 95]} change={memory => monitoring.save({ ...monitoring.settings, memory })}/></Row>
          <Row title="Background checks" hint="Keep checking while another page is open or the window is minimized.">
            <Switch label="Background checks" on={monitoring.settings.background} change={background => monitoring.save({ ...monitoring.settings, background })}/></Row>
        </Group></>}
        {page === "privacy" && <>
          <Group title="Privacy">
            <Row title={title} hint={<span role="status">{problem || detail}</span>}>
              <button className="btn" disabled={store === "session"} onClick={() => { setSessionOnly(true); setStore("session"); report(""); }}>Use session only</button>
              {store !== "unlocked" && <button className="btn primary" disabled={store === "checking" || (!desktop && !demo)} onClick={() => void unlock()}>Unlock store</button>}</Row>
            <Row title="Diagnostics" hint="Credentials and request bodies are never included."><button className="btn" onClick={() => review("diagnostics")}>Preview diagnostics</button></Row>
          </Group>
          <Group title="History">
            <Row title="Keep request history" hint={error || `${entries.length} requests, ${workflows.length} reports and ${timelines.length} timelines saved in this workspace`}>
              <Switch label="Keep request history" on={enabled} change={on => apply({ kind: "enable", enabled: on })}/></Row>
            {!!workflows.length && <div className="settings-block"><details><summary>Workflow reports ({workflows.length})</summary>
              {workflows.map(({at,container,engine,report},i)=><details key={i}>
                <summary>{new Date(at*1000).toLocaleString()} · {engine} · {container.slice(0,12)} · {report.passed?"Passed":"Failed"}</summary>
                {report.steps.map(s=><p key={s.index}>{s.index}. HTTP {s.actual} · expected {s.expected} · {s.ms} ms</p>)}
              </details>)}
            </details></div>}
            <Row title="Clear history" hint="Keeps up to 100 requests and 50 reports. Saved requests stay."><button className="btn danger" disabled={!entries.length && !workflows.length && !timelines.length} onClick={() => review("history")}>Clear history</button></Row>
          </Group>
        </>}
        {page === "about" && <>
          <div className="about-head"><img src="/stacklab.svg" width="156" alt="StackLab"/><small>Version {version}, by @Meng-Hor001</small></div>
          {updates && <Group title="Updates">
            <Row title="Check for updates automatically" hint={desktop ? "Nothing downloads without your click." : "Needs the installed desktop app."}>
              <Switch label="Check for updates automatically" on={updates.automatic} disabled={updates.busy || !desktop} change={updates.enable}/></Row>
            <Row title={updates.latest ? "Version " + updates.latest.version + " is available" : "Version " + version}
              hint={<span role="status">{updates.message || "The version you are using."}{updates.latest && !updates.latest.installable && " Use Downloads to install it yourself."}</span>}>
              {desktop && <button className="btn" onClick={() => showWhatsNew()}>What’s new</button>}
              {updates.latest?.installable ? !updates.progress && <button className="btn primary" disabled={updates.busy} onClick={() => void updates.install()}>Download and install</button> :
                <button className="btn" disabled={updates.busy || !desktop} onClick={() => void updates.check()}>{updates.checkFailed ? "Try again" : "Check now"}</button>}</Row>
            {updates.progress && updates.progress[1] !== 0 && <div className="settings-block update-panel">
              <progress aria-label="Update download" max={updates.progress[1] ?? 1} value={updates.progress[1] ? updates.progress[0] : undefined}/></div>}
          </Group>}
          {(desktop || demo) && <Group title="This computer"><ThisComputer/></Group>}
          <Group title="Links">
            <Row title="StackLab on GitHub" hint="Read the code, report a problem or download any version.">
              <button className="btn" onClick={() => visit(true, linkFailed)}>Downloads</button>
              <button className="btn" onClick={() => visit(false, linkFailed)}>GitHub</button></Row>
          </Group>
        </>}
        </div></section>}
      </div>
    </div>
    <ConfirmDialog open={dialog === "diagnostics"} title="Sanitized diagnostics" description="Review the content before copying it."
      confirm="Copy preview" onClose={() => review(null)} onConfirm={async () => {
        try { await navigator.clipboard.writeText(diagnostics); notify({ title: "Diagnostics copied", detail: "Credentials are never included" }); }
        catch { notify({ title: "Clipboard unavailable", detail: "Select the preview text to copy it", tone: "amber" }); }
        review(null);
      }}><pre className="settings-preview">{diagnostics}</pre></ConfirmDialog>
    <ConfirmDialog open={dialog === "history"} danger title="Clear request history" confirm="Clear history"
      description="Remove sanitized requests, workflow reports and saved lifecycle events. Saved templates stay available." onClose={() => review(null)} onConfirm={() => {
        apply({ kind: "clear" });
        review(null);
        notify({ title: "Request history cleared", detail: "Saved templates are still available" });
      }}/>
    <Toast notice={notice} dismiss={() => notify(null)}/>
  </main>;
}

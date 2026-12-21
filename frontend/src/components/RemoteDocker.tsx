import { useEffect, useState } from "react";
import { demo, desktop, engine, multiRuntime, remote, selectEngine, sshKeys } from "../inventory";
import { blankHost, remoteAddress, sameHost, sshCommand, type RemoteHost, type RemoteStatus } from "../domain/remote";
import { commandError } from "../ipc/errors";
import { CommandLine } from "./CommandLine";
import { Icon } from "./Icon";
import { Select } from "./Select";

type Key = { name: string; fingerprint: string; loaded: boolean };

/** Connects one Docker host through the user's own SSH keys and known_hosts. */
export function RemoteDocker({ open }: { open: () => void }) {
  const [hosts, setHosts] = useState<RemoteHost[]>(remote.hosts);
  const [draft, edit] = useState<RemoteHost>(() => remote.hosts()[0] ?? blankHost);
  const [status, setStatus] = useState<RemoteStatus | null>(null);
  const [keys, setKeys] = useState<Key[]>([]);
  const [pending, wait] = useState("");
  const [error, fail] = useState("");
  useEffect(() => {
    if (!desktop) return;
    let current = true;
    remote.status().then(next => { if (current) setStatus(next); }, () => {});
    sshKeys().then(found => { if (current) setKeys(found.keys); }, () => {});
    return () => { current = false; };
  }, []);

  const selected = hosts.find(host => sameHost(host, draft));
  const active = status?.connected ? status : null;
  const current = !!active && active.host === remoteAddress(draft) && active.socket === draft.socket;
  const inUse = multiRuntime || engine === "remote";
  let command = "";
  try { command = sshCommand(draft); } catch { /* Shown once the host is complete. */ }

  async function perform(label: string, task: () => Promise<unknown>) {
    wait(label);
    fail("");
    try { await task(); }
    catch (reason) { fail(commandError(reason).message); }
    finally {
      setStatus(await remote.status().catch(() => null));
      setHosts(remote.hosts());
      wait("");
    }
  }
  function change(patch: Partial<RemoteHost>) {
    edit({ ...draft, ...patch });
    fail("");
  }
  const field = (name: "host" | "user" | "port" | "socket", label: string, hint: string) =>
    <label className="field" data-name={name}>{label}
      <input className="mono" name={name} value={draft[name]} placeholder={hint} required={name === "host" || name === "socket"}
        inputMode={name === "port" ? "numeric" : undefined} autoCapitalize="off" autoComplete="off" spellCheck={false}
        disabled={!!pending} onChange={event => change({ [name]: event.target.value })}/></label>;

  return <section aria-label="Remote Docker" className="engine-detail">
    <div className="engine-head">
      <Icon name="server" size={20} className="text-mint"/><h2>Remote Docker</h2>
      <span role="status" className="dot" data-tone={active ? "mint" : status ? "amber" : "muted"}>
        {pending || (active ? "Connected" : status ? "Connection lost" : "Not connected")}</span>
    </div>
    {error && <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/>{error}</div>}
    {active && <dl className="engine-facts">
      <div><dt>Host</dt><dd>{active.host}</dd></div>
      <div><dt>Docker socket</dt><dd>{active.socket}</dd></div>
      <div><dt>Version</dt><dd>{active.version}</dd></div>
    </dl>}
    {active && <div className="engine-actions">
      <button className="btn primary" disabled={!!pending} onClick={() => inUse ? open() : selectEngine("remote")}>
        {inUse ? "Open all containers" : "Switch engine and reload"}</button>
      <button className="btn danger" disabled={!!pending} onClick={() => void perform("Disconnecting…", remote.disconnect)}>Disconnect</button>
    </div>}
    <form className="engine-section remote-form" onSubmit={event => {
      event.preventDefault();
      void perform("Connecting…", () => remote.connect(draft));
    }}>
      <h3>Docker host</h3>
      {hosts.length > 0 && <label className="field">Saved host
        <Select aria-label="Saved host" disabled={!!pending} value={selected ? String(hosts.indexOf(selected)) : ""}
          onChange={event => { edit(hosts[Number(event.target.value)] ?? blankHost); fail(""); }}>
          <option value="">New host</option>
          {hosts.map((host, index) => <option key={index} value={String(index)}>{remoteAddress(host)} · {host.socket}</option>)}
        </Select></label>}
      <div className="remote-fields">
        {field("host", "Host or SSH alias", "build.example.com")}
        {field("user", "Username, optional", "From SSH settings")}
        {field("port", "Port, optional", "22")}
      </div>
      {field("socket", "Docker socket on the host", "/var/run/docker.sock")}
      <label className="field">SSH key
        <Select aria-label="SSH key" disabled={!!pending} value={draft.key} onChange={event => {
          const key = keys.find(item => item.name === event.target.value);
          change({ key: key?.name ?? "", fingerprint: key?.fingerprint ?? "" });
        }}>
          <option value="">SSH defaults and agent</option>
          {draft.key && !keys.some(key => key.name === draft.key) && <option value={draft.key}>{draft.key} (not found)</option>}
          {keys.map(key => <option key={key.name} value={key.name}>{key.name}{key.loaded ? " (loaded)" : ""}</option>)}
        </Select></label>
      <div className="remote-actions">
        <button className={active ? "btn" : "btn primary"} disabled={!desktop || !!pending || current}>
          {pending || (current ? "Connected" : active ? "Switch to this host" : "Connect")}</button>
        {selected && !current && <button type="button" className="btn ghost" disabled={!!pending} onClick={() => {
          remote.forget(selected);
          setHosts(remote.hosts());
          edit(blankHost);
        }}>Forget host</button>}
        {!desktop && <span className="note">{demo ? "The demo cannot open SSH connections" : "Open the desktop app to connect"}</span>}
      </div>
    </form>
    <div className="engine-section">
      <h3>Before the first connection</h3>
      <p>Sign in once from a terminal, compare the host key fingerprint and accept it. StackLab refuses unknown or changed host keys and never asks for a password.</p>
      {command && <CommandLine command={command}/>}
      <p>Access to the Docker socket gives full control of that host. Your SSH user needs permission to open it.</p>
    </div>
    <div className="engine-section">
      <h3>On a remote host</h3>
      <p>Containers, images, volumes, networks, logs, metrics, files and terminals work as usual. Published ports open on the remote host, so requests, health checks and local HTTPS do not reach them. Compose, host directories, and container backups need a local engine. Named volume backups and restores work over SSH.</p>
    </div>
  </section>;
}

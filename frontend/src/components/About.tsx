import { useEffect, useState } from "react";
import type { SystemDetails } from "../ipc/client";
import type { Updates } from "../state/useUpdates";
import { aboutSystem, demo, desktop, openProject } from "../inventory";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { showWhatsNew, WhatsNew } from "./WhatsNew";
import { commandError } from "../ipc/errors";

import { version } from "../../package.json";
export { version };
const gib = (n:number) => (n / 2**30).toFixed(1);
export function SystemGrid({ info }: {info: SystemDetails}) {
  const rows = [
    ["Device name",info.device],["OS name",info.os],
    ["Processor",info.processor && info.processor + (info.cores ? " ("+info.cores+")" : "")],
    ["Kernel version",info.kernel],
    ["Memory",info.memory ? gib(info.memory)+" GiB" : ""],
    ["Disk capacity",info.disk && gib(info.disk[0])+" / "+gib(info.disk[1])+" GiB"],
    ["Graphics",info.graphics],["Desktop",info.desktop],["Shell",info.shell],
    ["Uptime",info.uptime == null ? "" : Math.floor(info.uptime/3600)+"h "+Math.floor(info.uptime%3600/60)+"m"],
  ];
  return <dl className="system-grid">
    {rows.map(([key,value]) => <div key={key}>
      <dt>{key}</dt>
      <dd>{value || "—"}</dd>
    </div>)}
  </dl>;
}

const sample: SystemDetails = { device:"workstation", os:"Arch Linux", processor:"AMD Ryzen 7", cores:8, kernel:"7.3.4-arch1-1",
  memory:15998753177, disk:[61955203597,255980071322], graphics:"Radeon 680M", desktop:"GNOME", shell:"bash", uptime:22320 };
const close = () => document.querySelector<HTMLDialogElement>("#about-stacklab")?.close();

/** Asks before a verified update replaces the running app. */
export function UpdateConfirm({ updates }: { updates: Updates }) {
  const { latest, ready, accepted, answer } = updates;
  return <ConfirmDialog open={ready && !!latest} title="Install StackLab update"
    description="The download is verified. StackLab will install it and restart. Save your work first. Running terminals will close."
    facts={[["Installed version", "v" + version], ["New version", "v" + latest?.version]]}
    confirm="Install and restart" cancel="Not now" pending={accepted ? "Installing…" : undefined}
    onClose={() => void answer(false)} onConfirm={() => void answer(true)}/>;
}

export function About({ openRuntimes, updates }: { openRuntimes?: () => void; updates: Updates }) {
  const { automatic, message, busy, checkFailed, latest, progress, report, check, install } = updates;
  const [info, setInfo] = useState<SystemDetails>(demo ? sample : {});
  useEffect(() => {
    const dialog = document.querySelector<HTMLDialogElement>("#about-stacklab");
    if (!desktop || !dialog) return;
    let revision = 0;
    function load() {
      const request = ++revision;
      void aboutSystem().then(data => { if (request === revision) setInfo(data); })
        .catch(() => report("System details unavailable."));
    }
    dialog.addEventListener("stacklab-open",load);
    return () => { revision++; dialog.removeEventListener("stacklab-open",load); };
  }, []);
  function visit(releases: boolean) {
    if (desktop) void openProject(releases).catch(error => report(commandError(error).message));
    else window.open("https://github.com/Meng-Hor001/stack_lab" + (releases ? "/releases" : ""),"_blank","noopener,noreferrer");
  }
  return <><dialog id="about-stacklab" className="sheet" aria-labelledby="about-title" onCancel={e=>{ if(progress) e.preventDefault(); }} onClose={() => { if (desktop) setInfo({}); }}>
      <div className="about-head">
        <div><h1 id="about-title"><img src="/stacklab.svg" width="156" alt="StackLab"/></h1><small>Version {version}, by @Meng-Hor001{desktop && <> · <button className="link" onClick={() => showWhatsNew(true)}>What’s new</button></>}</small></div>
        <form method="dialog"><button disabled={!!progress} aria-label="Close About" className="icon-btn"><Icon name="close" size={16}/></button></form>
      </div>
      <div className="min-h-0 overflow-auto">{(desktop || demo) && <SystemGrid info={info}/>}</div>
      <div className="about-updates">
        <label><input className="sl-check" type="checkbox" checked={automatic} disabled={busy || !desktop} onChange={event => updates.enable(event.target.checked)}/>Check for updates automatically</label>
        <button className="link" disabled={busy || !desktop} onClick={() => void check()}>{checkFailed ? "Retry update check" : "Check for updates"}</button>
      </div>
      {message && <div className="update-panel">
        <strong role="status">{message}</strong>
        {latest && desktop && <button className="link" onClick={() => showWhatsNew()}>See what’s new in v{latest.version}</button>}
        {latest && !latest.installable && <p>Use Downloads to install the latest version manually.</p>}
        {progress && progress[1]!==0 && <progress aria-label="Update download" max={progress[1] ?? 1}
          value={progress[1] ? progress[0] : undefined}/>}
        {latest?.installable && !progress && <>
          <small>Save your work first. StackLab will verify the download and ask before restarting.</small>
          <div><button className="btn" onClick={close}>Later</button>
            <button className="btn primary" disabled={busy} onClick={()=>void install()}>Download and install v{latest.version}</button></div>
        </>}
      </div>}
      <div className="sheet-actions">
        <button disabled={!!progress} className="btn" onClick={() => { close(); openRuntimes?.(); }}>Runtimes</button>
        {!latest?.installable && !progress && !checkFailed && <button className="btn" onClick={() => visit(true)}>Downloads</button>}
        <button className="btn" onClick={() => visit(false)}>GitHub</button>
      </div>
    </dialog><UpdateConfirm updates={updates}/>
    <WhatsNew updates={updates} update={() => startUpdate(updates)}/></>;
}

/** Shows the progress of the update, or how to install it by hand. */
export function startUpdate({ latest, install }: Updates) {
  showAbout();
  if (latest?.installable) void install();
}
export function showAbout() {
  const dialog = document.querySelector<HTMLDialogElement>("#about-stacklab");
  if (!dialog?.open) dialog?.showModal();
  dialog?.dispatchEvent(new Event("stacklab-open"));
}

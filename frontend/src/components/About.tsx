import { useEffect, useState } from "react";
import type { SystemDetails, UpdateOffer, UpdateProgress } from "../ipc/client";
import { aboutSystem, checkUpdate, installUpdate, demo, desktop, openProject } from "../inventory";
import { Icon } from "./Icon";
import { commandError } from "../ipc/errors";

import { version } from "../../package.json";
export { version };
const preference = "stacklab.checkUpdates";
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

export function About({ openRuntimes, canUpdate }: { openRuntimes?: () => void; canUpdate?:()=>boolean }) {
  const [automatic, enable] = useState(() => desktop && window.localStorage?.getItem(preference) === "yes");
  const [message, report] = useState("");
  const [busy, pending] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const [latest, offer] = useState<UpdateOffer | null>(null);
  const [notice,notify] = useState(false);
  const [progress,track] = useState<UpdateProgress>();
  async function install() {
    if (!latest?.installable || busy) return;
    if (canUpdate && !canUpdate()) {
      report("Save your API drafts and wait for pending work before updating.");
      return;
    }
    pending(true);
    notify(false);
    report("Checking the selected release…");
    track([0,null]);
    try {
      await installUpdate(latest.version, ([received,total]) => {
        track([received,total]);
        report(total===0 ? "Signature verified. Confirm installation in the system dialog." :
          "Downloading · " + (received/1048576).toFixed(1) + " MiB" +
          (total ? " of " + (total/1048576).toFixed(1) + " MiB" : ""));
      });
      report("Restarting StackLab…");
    } catch (error) {
      const failure = commandError(error);
      report(failure.code==="cancelled" ? "Update cancelled. Nothing was installed." : failure.message);
    } finally {
      track(undefined);
      pending(false);
    }
  }
  async function check() {
    pending(true);
    offer(null);
    notify(false);
    setCheckFailed(false);
    report("Checking for updates…");
    try {
      const next = await checkUpdate();
      offer(next);
      notify(!!next && !document.querySelector("#about-stacklab[open]"));
      report(next ? "StackLab v" + next.version + " is available." : "You’re up to date.");
    } catch (error) {
      setCheckFailed(true);
      report(commandError(error).message);
    } finally {
      pending(false);
    }
  }
  useEffect(() => { if (automatic) void check(); }, [automatic]);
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
  return <>
    {latest && notice && <button className="btn primary fixed right-6 bottom-16 z-20 shadow-lg"
      onClick={() => { notify(false); showAbout(); }}>StackLab v{latest.version} available</button>}
    <dialog id="about-stacklab" className="sheet" aria-labelledby="about-title" onCancel={e=>{ if(progress) e.preventDefault(); }} onClose={() => { notify(false); if (desktop) setInfo({}); }}>
      <div className="about-head">
        <div><h1 id="about-title"><img src="/stacklab.svg" width="156" alt="StackLab"/></h1><small>Version {version}, by @Meng-Hor001</small></div>
        <form method="dialog"><button disabled={!!progress} aria-label="Close About" className="icon-btn"><Icon name="close" size={16}/></button></form>
      </div>
      <div className="min-h-0 overflow-auto">{(desktop || demo) && <SystemGrid info={info}/>}</div>
      <div className="about-updates">
        <label><input className="sl-check" type="checkbox" checked={automatic} disabled={busy || !desktop} onChange={event => {
          const on = event.target.checked;
          window.localStorage.setItem(preference, on ? "yes" : "no");
          enable(on);
        }}/>Check for updates on startup</label>
        <button className="link" disabled={busy || !desktop} onClick={check}>{checkFailed ? "Retry update check" : "Check for updates"}</button>
      </div>
      {message && <div className="update-panel">
        <strong role="status">{message}</strong>
        {latest?.notes && !progress && <p>{latest.notes}</p>}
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
    </dialog>
  </>;
}

export function showAbout() {
  const dialog = document.querySelector<HTMLDialogElement>("#about-stacklab");
  dialog?.showModal();
  dialog?.dispatchEvent(new Event("stacklab-open"));
}

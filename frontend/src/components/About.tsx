import { useEffect, useState } from "react";
import type { SystemDetails } from "../ipc/client";
import { aboutSystem, checkUpdate, demo, desktop, openProject } from "../inventory";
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

export function About({ openRuntimes }: { openRuntimes?: () => void }) {
  const [automatic, enable] = useState(() => desktop && window.localStorage?.getItem(preference) === "yes");
  const [message, report] = useState("");
  const [busy, pending] = useState(false);
  const [latest, notify] = useState<string | null>(null);
  async function check() {
    pending(true);
    report("Checking GitHub…");
    try {
      const next = await checkUpdate();
      notify(next);
      report(next ? "StackLab v" + next + " is available." : "You’re up to date.");
    } catch (error) {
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
    {latest && <button className="btn primary fixed right-6 bottom-16 z-20 shadow-lg"
      onClick={() => { notify(null); showAbout(); }}>StackLab v{latest} available</button>}
    <dialog id="about-stacklab" className="sheet" aria-labelledby="about-title" onClose={() => { notify(null); if (desktop) setInfo({}); }}>
      <div className="about-head">
        <span className="state-tile"><Icon name="stacks" size={30}/></span>
        <div><h1 id="about-title">StackLab</h1><small>Version {version}, by @Meng-Hor001</small></div>
        <form method="dialog"><button aria-label="Close About" className="icon-btn"><Icon name="close" size={16}/></button></form>
      </div>
      <div className="min-h-0 overflow-auto">{(desktop || demo) && <SystemGrid info={info}/>}</div>
      <div className="about-updates">
        <label><input className="sl-check" type="checkbox" checked={automatic} disabled={busy || !desktop} onChange={event => {
          const on = event.target.checked;
          window.localStorage.setItem(preference, on ? "yes" : "no");
          enable(on);
        }}/>Check for updates on startup</label>
        {message && <span role="status" className="text-mint">{message}</span>}
        <button className="link" disabled={busy || !desktop} onClick={check}>Check for updates</button>
      </div>
      <div className="sheet-actions">
        <button className="btn" onClick={() => { close(); openRuntimes?.(); }}>Runtimes</button>
        <button className="btn" onClick={() => visit(true)}>Downloads</button>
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

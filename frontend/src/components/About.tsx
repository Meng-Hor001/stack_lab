import { useEffect, useState } from "react";
import type { SystemDetails } from "../ipc/client";
import { aboutSystem, checkUpdate, desktop, openProject } from "../inventory";
import { commandError } from "../ipc/errors";

import { version } from "../../package.json";
export { version };
const preference = "stacklab.checkUpdates";
const icons = [
  "M3 5h18v13H3z M1 20h22",
  "M4 6a8 3 0 1 0 16 0a8 3 0 1 0-16 0M4 6v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
  "M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
  "M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10",
  "M2 5h20v13H2zM7 18v2m4-2v2m4-2v2M13 11.5a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M5 9h5m-5 4h5",
  "M3 4h18v13H3zM12 17v4m-5 0h10M3 13h18",
  "M2 6h20v11H2zM6 10v3m4-3v3m4-3v3m4-3v3M6 17v2m4-2v2m4-2v2m4-2v2",
  "M2 4h20v16H2zM6 9l3 3-3 3m6 0h5",
  "M3 14l3-9h12l3 9v5H3zM3 14h18m-5 2.5h2",
  "M12 5a8 8 0 1 0 .01 0M12 9v4l3 2M9 2h6",
];
const gib = (n:number) => (n / 2**30).toFixed(1);
export function SystemGrid({ info }: {info: SystemDetails}) {
  const rows = [
    ["Device name",info.device],["OS name",info.os],
    ["Processor",info.processor && info.processor + (info.cores ? " ("+info.cores+")" : "")],
    ["Kernel version",info.kernel],["Graphics",info.graphics],["Desktop",info.desktop],
    ["Memory",info.memory ? gib(info.memory)+" GiB" : ""],["Shell",info.shell],
    ["Disk capacity",info.disk && gib(info.disk[0])+" / "+gib(info.disk[1])+" GiB"],
    ["Uptime",info.uptime == null ? "" : Math.floor(info.uptime/3600)+"h "+Math.floor(info.uptime%3600/60)+"m"],
  ];
  return <dl className="system-grid">
    {rows.map(([key,value],i) => <div key={key}>
      <dt><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons[i]}/></svg>{key}</dt>
      <dd>{value || "—"}</dd>
    </div>)}
  </dl>;
}

export function About() {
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
  const [info, setInfo] = useState<SystemDetails>({});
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
    else window.open("https://github.com/Meng-Hor001/stack_lab","_blank","noopener,noreferrer");
  }
  return <>
    {latest && <button className="fixed right-5 bottom-16 z-20 bg-mint text-field shadow-lg"
      onClick={() => { notify(null); showAbout(); }}>StackLab v{latest} available</button>}
    <dialog id="about-stacklab" aria-labelledby="about-title" onClose={() => { notify(null); setInfo({}); }}>
      <form method="dialog" className="absolute right-4 top-4"><button aria-label="Close About" className="plain text-xl">×</button></form>
      <div className="flex flex-col items-center text-center">
        <img className="size-28" src="/icons/mark.svg" alt="" />
        <h1 className="text-2xl font-semibold tracking-wide" id="about-title">StackLab</h1>
        <div className="mt-1 text-sm text-soft">v{version} · by @Meng-Hor001</div>
      </div>
      {desktop && <SystemGrid info={info}/>}
      <button className="project-link" onClick={() => visit(false)}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M14 3h7v7m0-7L10 14M11 5H4v15h15v-7"/></svg>
        Meng-Hor001/stack_lab
      </button>
      <div className="flex flex-wrap items-center justify-center gap-3 text-sm">
        <button className="plain" onClick={() => {
          document.querySelector<HTMLDialogElement>("#about-stacklab")?.close();
          document.querySelector<HTMLDialogElement>("#stacklab-settings")?.showModal();
        }}>Workspace and runtimes</button>
        {desktop && <>
          <button className="plain" disabled={busy} onClick={check}>Check for updates</button>
          <button className="plain" onClick={() => visit(true)}>Downloads</button>
          <label className="flex items-center gap-2 text-soft">
            <input className="size-4 accent-mint" type="checkbox" checked={automatic} disabled={busy} onChange={event => {
              const on = event.target.checked;
              window.localStorage.setItem(preference, on ? "yes" : "no");
              enable(on);
            }}/> Check on startup
          </label>
        </>}
      </div>
      {message && <div role="status" className="mt-3 text-center text-sm text-mint">{message}</div>}
    </dialog>
  </>;
}

export function showAbout() {
  const dialog = document.querySelector<HTMLDialogElement>("#about-stacklab");
  dialog?.showModal();
  dialog?.dispatchEvent(new Event("stacklab-open"));
}

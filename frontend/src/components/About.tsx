import { useEffect, useState } from "react";
import type { SystemDetails } from "../ipc/client";
import type { Updates } from "../state/useUpdates";
import { aboutSystem, demo, desktop, openProject } from "../inventory";
import { ConfirmDialog } from "./ConfirmDialog";
import { WhatsNew } from "./WhatsNew";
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

/** Asks before a verified update replaces the running app. */
export function UpdateConfirm({ updates }: { updates: Updates }) {
  const { latest, ready, accepted, answer } = updates;
  return <ConfirmDialog open={ready && !!latest} title="Install StackLab update"
    description="The download is verified. StackLab will install it and restart. Save your work first. Running terminals will close."
    facts={[["Installed version", "v" + version], ["New version", "v" + latest?.version]]}
    confirm="Install and restart" cancel="Not now" pending={accepted ? "Installing…" : undefined}
    onClose={() => void answer(false)} onConfirm={() => void answer(true)}/>;
}

/** The details of this computer, read each time About opens. */
export function ThisComputer() {
  const [info, set] = useState<SystemDetails>(demo ? sample : {});
  const [problem, fail] = useState("");
  useEffect(() => {
    if (!desktop) return;
    let current = true;
    aboutSystem().then(data => { if (current) set(data); }, () => { if (current) fail("System details unavailable."); });
    return () => { current = false; };
  }, []);
  return problem ? <div className="settings-block"><p role="alert">{problem}</p></div> : <SystemGrid info={info}/>;
}

/** Opens the project page or its downloads. */
export function visit(releases: boolean, fail: (message: string) => void) {
  if (desktop) void openProject(releases).catch(error => fail(commandError(error).message));
  else window.open("https://github.com/Meng-Hor001/stack_lab" + (releases ? "/releases" : ""), "_blank", "noopener,noreferrer");
}

const opened = "stacklab:about";
/** Opens Settings, About. With `install` it also starts the update, once unsaved requests are safe. */
export const showAbout = (install = false) => { window.dispatchEvent(new CustomEvent(opened, { detail: install })); };

/** The windows an update can open on any page. */
export function UpdateDialogs({ updates, open }: { updates: Updates; open: (install: boolean) => void }) {
  useEffect(() => {
    const show = (event: Event) => open((event as CustomEvent<boolean>).detail);
    window.addEventListener(opened, show);
    return () => window.removeEventListener(opened, show);
  });
  return <><UpdateConfirm updates={updates}/><WhatsNew updates={updates} update={() => showAbout(true)}/></>;
}

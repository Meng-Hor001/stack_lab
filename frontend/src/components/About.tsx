import { useEffect, useState } from "react";
import { checkUpdate, desktop } from "../inventory";
import { commandError } from "../ipc/errors";

export const version = "0.1.8";
const preference = "stacklab.checkUpdates";
const releases = "https://github.com/Meng-Hor001/stack_lab/releases/latest";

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
  return <>
    {latest && <button className="fixed right-5 bottom-5 z-20 bg-mint text-field shadow-lg"
      onClick={() => { notify(null); showAbout(); }}>StackLab v{latest} available</button>}
    <dialog id="about-stacklab" aria-labelledby="about-title"
      className="m-auto w-[460px] rounded-xl border border-edge bg-raised p-6 text-ink backdrop:bg-black/60"
      onClose={() => notify(null)}>
      <div className="flex items-center gap-3">
        <img src="/icons/mark.svg" alt="" />
        <h1 id="about-title">StackLab v{version}</h1>
      </div>
      <p className="mx-0 text-soft">Local container management · All runtimes</p>
      {desktop ? <>
        <label className="flex items-center gap-2 mt-5">
          <input type="checkbox" checked={automatic} disabled={busy} onChange={event => {
            const on = event.target.checked;
            window.localStorage.setItem(preference, on ? "yes" : "no");
            enable(on);
          }} /> Check for updates on startup
        </label>
        <p className="mx-0 text-soft">Checks contact GitHub directly. No container or workspace data is sent. Updates are installed manually.</p>
        <div role="status" className="my-3 text-mint">{message}</div>
        <label className="block">Release downloads
          <input className="w-full mt-2 font-mono text-sm" readOnly value={releases} onFocus={e => e.target.select()} />
        </label>
        <p className="mx-0 text-soft">Copy this address into your browser to download an installer.</p>
      </> : <p>Update checks are available in the desktop app.</p>}
      <form method="dialog" className="mt-5 flex gap-2">
        {desktop && <button type="button" disabled={busy} onClick={check}>Check for updates</button>}
        <button className="primary ml-auto">Done</button>
      </form>
    </dialog>
  </>;
}

export function showAbout() {
  document.querySelector<HTMLDialogElement>("#about-stacklab")?.showModal();
}

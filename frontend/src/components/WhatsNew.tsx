import { useEffect, useRef, useState } from "react";
import { pieces, readNotes, type Release } from "../domain/releaseNotes";
import { desktop, openProject, releaseNotes } from "../inventory";
import { commandError } from "../ipc/errors";
import type { Updates } from "../state/useUpdates";
import { version } from "../../package.json";
import { Icon } from "./Icon";

const opened = "stacklab:whats-new";
/** Opens the notes of the new version, or of the installed one. */
export const showWhatsNew = (installed = false) => { window.dispatchEvent(new CustomEvent(opened, { detail: installed })); };

function Line({ text }: { text: string }) {
  return <>{pieces(text).map(({ text, kind }, i) => kind === "code" ? <code key={i}>{text}</code> : kind === "strong" ? <b key={i}>{text}</b> : text)}</>;
}

export function ReleaseList({ releases }: { releases: Release[] }) {
  return <div className="release-list">{releases.map(release => {
    const sections = readNotes(release.notes), date = new Date(release.date);
    return <section key={release.version} aria-label={"Version " + release.version}>
      <h3>Version {release.version}{release.date && !Number.isNaN(date.valueOf()) && <time dateTime={release.date}>{date.toLocaleDateString(undefined, { dateStyle: "medium" })}</time>}</h3>
      {sections.map(({ title, text, items }, i) => <div key={i}>
        {title && !/^what.?s? (is )?new$/i.test(title) && <h4>{title}</h4>}
        {text.map((line, n) => <p key={n}><Line text={line}/></p>)}
        {items.length > 0 && <ul>{items.map((line, n) => <li key={n}><Line text={line}/></li>)}</ul>}
      </div>)}
      {!sections.length && <p>This version has no notes.</p>}
    </section>;
  })}</div>;
}

export function WhatsNew({ updates, update }: { updates: Updates; update: () => void }) {
  const { latest, busy, progress } = updates;
  const dialog = useRef<HTMLDialogElement>(null);
  const [installed, choose] = useState(false);
  const [releases, show] = useState<Release[]>();
  const [error, fail] = useState("");
  const request = useRef(0);
  const live = useRef(latest);
  live.current = latest;
  async function load(own: boolean) {
    const turn = ++request.current, offer = own ? null : live.current;
    choose(!offer); show(undefined); fail("");
    try {
      const found = await releaseNotes(offer?.version ?? null);
      if (turn === request.current) show(found);
    } catch (reason) {
      if (turn !== request.current) return;
      // The update check may already have brought the notes of the newest version.
      if (offer?.notes) show([{ version: offer.version, date: "", notes: offer.notes }]);
      else fail(commandError(reason).message);
    }
  }
  useEffect(() => {
    function open(event: Event) {
      if (!dialog.current?.open) dialog.current?.showModal();
      void load((event as CustomEvent<boolean>).detail);
    }
    window.addEventListener(opened, open);
    return () => { request.current++; window.removeEventListener(opened, open); };
  }, []);
  const offered = installed ? null : latest;
  return <dialog ref={dialog} className="sheet whats-new" aria-labelledby="whats-new-title">
    <div className="sheet-body">
      <h2 id="whats-new-title">{offered ? "What’s new in StackLab " + offered.version : "What’s new in this version"}</h2>
      <p>{offered ? "You have version " + version + "." + (releases && releases.length > 1 ? " This update includes " + releases.length + " versions." : "") : "You have version " + version + "."}</p>
      {!releases && !error && <p role="status">Loading release notes…</p>}
      {error && <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/>{error}</div>}
      {releases && <ReleaseList releases={releases}/>}
    </div>
    <div className="sheet-actions">
      <button className="btn" disabled={!desktop} onClick={() => void openProject(true).catch(reason => fail(commandError(reason).message))}>View on GitHub</button>
      <div className="spacer"/>
      {error && <button className="btn" onClick={() => void load(installed)}>Try again</button>}
      <button className="btn" onClick={() => dialog.current?.close()}>Close</button>
      {offered && !progress && <button className="btn primary" disabled={busy} onClick={() => { dialog.current?.close(); update(); }}>{offered.installable ? "Update now" : "How to update"}</button>}
    </div>
  </dialog>;
}

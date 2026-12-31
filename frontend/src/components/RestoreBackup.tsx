import { useState } from "react";
import { helperImage, needsHelper, type Page, type ResourceGroup } from "../domain/resources";
import { bytes } from "../domain/monitoring";
import { freeName, nameProblem, originalName, userOf, type OpenedBackup } from "../domain/restore";
import { isRemote, mainRuntime } from "../domain/runtimes";
import { engine, runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import { recordBackup } from "../state/backupHistory";
import { closeBackup, openBackup, useOpenedBackup } from "../state/restore";
import type { useInventory } from "../state/useInventory";
import { ConfirmDialog } from "./ConfirmDialog";
import { Destination } from "./Destination";
import { Icon } from "./Icon";

type Props = { state: ReturnType<typeof useInventory>; groups?: ResourceGroup[]; navigate: (page: Page) => void };

/** Opens by itself after `openBackup`, on any page. */
export function RestoreBackup(props: Props) {
  const opened = useOpenedBackup();
  if (opened?.backup) return <Restore key={opened.backup.id} backup={opened.backup} {...props}/>;
  return <ConfirmDialog open={!!opened} title="Cannot restore this backup" description={opened?.error} cancel="Close" confirm="Choose another file"
    onConfirm={() => { closeBackup(); void openBackup(); }} onClose={closeBackup}/>;
}

function Line({ text }: { text: string }) {
  const [copied, done] = useState(false);
  return <div className="copy-line"><code>{text}</code>
    <button className="icon-btn" aria-label="Copy this line" title="Copy" onClick={() => void navigator.clipboard.writeText(text).then(() => done(true), () => {})}>
      <Icon name={copied ? "check" : "copy"} size={14}/></button></div>;
}

/** How to use the restored data, with the exact line to paste. */
export function NextSteps({ kind, name, original, user }: { kind: OpenedBackup["kind"]; name: string; original: string; user?: { container: string; path: string } }) {
  if (kind === "container") return <p>It is stopped and has no ports, network or volumes yet. Open its … menu and choose Edit and recreate to add them.</p>;
  if (user && name !== original) return <><p>{user.container} still uses the old data. To use the restored data:</p>
    <ol className="restore-steps">
      <li>In Containers, open the … menu of {user.container} and choose Edit and recreate.</li>
      <li>Paste this line under Named volumes:<Line text={name + ":" + user.path}/></li>
      <li>Stop {user.container}, then start the new container.</li>
    </ol></>;
  return <><p>{name === original ? "It has the same name as before, so a container that is created again with this volume finds the data." : "No container uses it yet."}</p>
    <p>For a new container, add this line under Named volumes. Change /data to the folder where the app keeps its data.</p>
    <Line text={name + ":/data"}/></>;
}

const stages = ["Starting…", "Opening the file…", "Checking the file…", "Restoring…", "Restoring…"];

function Restore({ backup, state, groups, navigate }: Props & { backup: OpenedBackup }) {
  const volume = backup.kind === "volume";
  const sources = state.sources.filter(source => source.connection?.generation && (volume || !isRemote(source)));
  const runtime = mainRuntime(sources, engine);
  const group = groups?.find(entry => entry.data.server === runtime?.server);
  const taken = volume ? group?.data.volumes.map(entry => entry.name) ?? [] :
    state.rows.filter(row => row.runtime?.server === runtime?.server).map(row => row.name);
  const original = originalName(backup);
  const [typed, edit] = useState<string>();
  const name = typed ?? freeName(original, taken);
  const [password, enter] = useState("");
  const [job, start] = useState("");
  const [stage, progress] = useState("");
  const [error, fail] = useState("");
  const [finished, finish] = useState<React.ComponentProps<typeof NextSteps>>();
  const problem = nameProblem(name, taken);
  const helper = volume && needsHelper(runtime);
  async function restore() {
    const generation = runtime?.connection?.generation;
    if (!runtime || !generation || problem || job) return;
    const id = crypto.randomUUID(), client = runtimeClient(runtime.engine);
    // Read before the restore adds the new volume.
    const user = volume ? userOf(original, group) : undefined;
    start(id); fail(""); progress(helper ? "Downloading alpine:3.21…" : stages[0]);
    let timer = 0;
    try {
      if (helper) await client.resourceAction(runtime.server, { kind: "pull_image", reference: helperImage });
      timer = window.setInterval(() => void client.volumeControl(id, false).then(([step, moved, total]) =>
        progress((stages[step] ?? stages[0]) + (step === 3 && total ? " " + Math.min(100, Math.floor(100 * moved / total)) + "%" : ""))).catch(() => {}), 500);
      await client.restoreBackup(runtime.server, generation, backup.id, name, password || null, id);
      recordBackup(volume ? "Volume" : "Container", true, runtime.label + " · " + name);
      finish({ kind: backup.kind, name, original, user });
    } catch (reason) {
      const failure = commandError(reason);
      if (failure.code !== "cancelled") fail(failure.message);
    } finally {
      clearInterval(timer);
      enter(""); start("");
      void state.refresh();
    }
  }
  function show() {
    closeBackup();
    if (!volume) { state.filter(""); state.search(""); }
    navigate(volume ? "Volumes" : "Containers");
  }
  if (finished) return <ConfirmDialog open title={volume ? "Your data is back" : "Your container is back"}
    description={<>{volume ? "It is in the new volume " : "It is the new container "}<b>{finished.name}</b>. Nothing else was changed.</>}
    cancel="Close" confirm={volume ? "Show volumes" : "Show containers"} onClose={closeBackup} onConfirm={show}><NextSteps {...finished}/></ConfirmDialog>;
  return <ConfirmDialog open title={"Restore " + original}
    description={volume ? "StackLab puts the saved data in a new volume. The data you have now does not change." :
      "StackLab creates a new stopped container. The containers you have now do not change. Volumes are not in this file."}
    facts={[...(backup.saved ? [["Saved", new Date(backup.saved * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })] as [string, string]] : []),
      ["File", backup.file], ["Size", bytes(backup.size).join(" ")]]}
    confirm="Restore" pending={job ? "Restoring…" : undefined} waiting={job ? stage : undefined}
    blocked={!runtime || !!problem || backup.locked && !password}
    error={error || (runtime ? undefined : "No engine is running. Start one from the sidebar, then try again.")}
    onClose={closeBackup} onConfirm={() => void restore()}>
    <Destination target={runtime}/>
    <div className="backup-options"><label>{volume ? "Name of the new volume" : "Name of the new container"}
      <input value={name} maxLength={128} disabled={!!job} spellCheck={false} aria-invalid={!!problem} onChange={event => edit(event.target.value)}/>
      {problem && <small className="text-danger" role="alert">{problem}</small>}</label></div>
    {backup.locked && <div className="backup-options"><label>Password of this backup
      <input type="password" autoComplete="off" maxLength={1024} disabled={!!job} value={password} onChange={event => enter(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter" && password) void restore(); }}/></label></div>}
    {helper && <p>StackLab first downloads the small image alpine:3.21, which reads and writes volumes.</p>}
    <p>Only restore files that you trust.</p>
    {job && runtime && <button className="btn mt-3" onClick={() => void runtimeClient(runtime.engine).volumeControl(job, true).catch(() => {})}>Stop restoring</button>}
  </ConfirmDialog>;
}

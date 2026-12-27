import { useState } from "react";
import type { Container } from "../domain/containers";
import { copyProgress } from "../domain/copyProgress";
import { runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import type { useInventory } from "../state/useInventory";
import { ConfirmDialog, Facts } from "./ConfirmDialog";

/** Copies stopped containers of another local engine into StackLab Engine. The desktop asks before it starts. */
export function CopyContainer({ rows, state, close }: { rows: Container[]; state: ReturnType<typeof useInventory>; close: () => void }) {
  const [first] = rows, several = rows.length > 1;
  const [name, edit] = useState(first.name);
  const [job, start] = useState("");
  const [step, progress] = useState("");
  const [error, fail] = useState("");
  const source = first.runtime;
  const client = source && runtimeClient(source.engine);
  const names = several ? rows.map(row => row.name) : [name];
  const valid = names.every(value => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,127}$/.test(value));
  const taken = names.filter(value => state.rows.some(other => other.runtime?.engine === "native" && other.name === value));
  const title = several ? "project " + first.compose_project : first.name;
  async function submit() {
    if (!client || !source.connection?.generation || job) return;
    const id = crypto.randomUUID();
    start(id); state.lock(true); fail(""); state.fail(""); state.tell(""); progress(copyProgress([0, 0, 0], names));
    const timer = window.setInterval(() => void client.volumeControl(id, false).then(now => progress(copyProgress(now, names))).catch(() => {}), 500);
    let message = "";
    try { message = await client.copyContainers(rows.map((row, i) => [row.id, names[i]]), source.server, source.connection.generation, id); }
    catch (reason) {
      const problem = commandError(reason);
      if (problem.code === "cancelled") close(); else fail(problem.message);
    } finally {
      window.clearInterval(timer);
      await state.refresh();
      start(""); state.lock(false);
    }
    if (message) { close(); state.tell(message); }
  }
  return <ConfirmDialog open title={"Copy " + title + " to StackLab Engine"}
    description={several ? "Makes new stopped containers in StackLab Engine with the same files, settings, ports and volume data. The originals stay in " + (source?.label ?? "their engine") + ", unchanged." :
      "Makes a new stopped container in StackLab Engine with the same files, settings, ports and volume data. The original stays in " + (source?.label ?? "its engine") + ", unchanged."}
    confirm="Review copy…" blocked={!valid || !!taken.length || !source?.connection?.generation} pending={job ? "Copying…" : undefined} waiting={job ? step : undefined}
    error={error || undefined} onClose={close} onConfirm={() => void submit()}>
    <div className="grid gap-3 mt-4">
    {several ? <Facts items={rows.map(row => [row.name, row.image])}/> :
      <label className="grid gap-2">Name in StackLab Engine<input className="w-full" disabled={!!job} value={name} maxLength={128} spellCheck={false} autoComplete="off"
        aria-invalid={!valid || !!taken.length} onChange={event => { edit(event.target.value); fail(""); }}/></label>}
    {!!taken.length && !job && <span role="alert" className="text-danger">{several ? "StackLab Engine already has " + taken.join(", ") + ". Rename or remove " + (taken.length === 1 ? "it" : "them") + " there first." :
      "StackLab Engine already has a container with this name."}</span>}
    <span className="text-soft">{several ? "The originals and the copies use the same ports, so run only one set at a time. If one container cannot be copied, none are kept." : "Both containers use the same ports, so run only one of them at a time."}</span>
    {job && client && <button className="btn justify-self-start" onClick={() => void client.volumeControl(job, true).catch(reason => fail(commandError(reason).message))}>Cancel copy</button>}
    </div>
  </ConfirmDialog>;
}

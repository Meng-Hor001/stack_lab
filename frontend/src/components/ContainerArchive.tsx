import { useState } from "react";
import type { Container } from "../domain/containers";
import { isRemote } from "../domain/runtimes";
import { runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import { recordBackup } from "../state/backupHistory";
import type { useInventory } from "../state/useInventory";
import { ConfirmDialog } from "./ConfirmDialog";

export function ContainerArchive({ state, backup, close, volumes }: { volumes: () => void; state: ReturnType<typeof useInventory>; backup?: Container; close: () => void }) {
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const source = backup?.runtime;
  const valid = source && !isRemote(source) && state.sources.some(s => s.engine === source.engine && s.server === source.server &&
    s.connection?.generation && s.connection.generation === source.connection?.generation);
  function dismiss() { close(); fail(""); }
  async function submit() {
    if (!valid || !backup || !source.connection?.generation || busy) return;
    wait(true); state.lock(true); fail(""); state.fail(""); state.tell("");
    try {
      const message = await runtimeClient(source.engine).archive(source.server, source.connection.generation, backup.id, backup.name);
      recordBackup("Container", false, source.label + " · " + backup.name);
      dismiss();
      state.tell(message);
    } catch (reason) {
      const problem = commandError(reason);
      if (problem.code === "cancelled") dismiss();
      else fail(problem.message);
    } finally {
      await state.refresh();
      wait(false); state.lock(false);
    }
  }
  return <ConfirmDialog open={!!backup} title={"Back up " + (backup?.name ?? "")}
    description="Save the files and image of this stopped container to a new .slbackup file. The file is not encrypted and may contain secrets."
    confirm="Save backup…" blocked={!valid} pending={busy ? "Working…" : undefined}
    error={error || (source && !valid ? "The engine changed. Close this window and refresh." : undefined)} onClose={dismiss} onConfirm={() => void submit()}>
    <p>Its volumes, mounted folders, ports and networks are not in the file. Back up its volumes separately.</p>
    <button className="btn" disabled={busy} onClick={() => { dismiss(); volumes(); }}>Open Volumes</button>
  </ConfirmDialog>;
}

import { useState } from "react";
import type { Runtime } from "../domain/runtimes";
import { runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import type { useInventory } from "../state/useInventory";
import { ConfirmDialog } from "./ConfirmDialog";
import { Select } from "./Select";

const identity = (s: Runtime) => JSON.stringify([s.engine,s.server,s.connection?.generation]);

export function ComposeProject({state}:{state: ReturnType<typeof useInventory>}) {
  const choices = state.sources.filter(s=>s.connection?.generation);
  const [selected,select] = useState<string>();
  const [up,start] = useState(true);
  const [pending,wait] = useState(false);
  const source = choices.find(s=>identity(s) === selected);
  async function choose() {
    if (pending || !source?.connection?.generation) return;
    wait(true);
    state.lock(true);
    state.tell("");
    state.fail("");
    let error = "";
    try {
      const message = await runtimeClient(source.engine).composeProject(source.server,source.connection.generation,up);
      state.tell(message);
      state.filter(up ? "compose" : "");
      state.search("");
    } catch (e) {
      const problem = commandError(e);
      if (problem.code !== "cancelled") error = problem.message;
    } finally {
      select(undefined);
      wait(false);
      await state.refresh();
      if (error) state.fail(error);
    }
  }
  return <>
    <button className="btn" disabled={state.busy || !choices.length}
      title={choices.length ? "Manage a Docker Compose project" : "Connect a local runtime to use Compose"}
      onClick={()=>{start(true);select(choices.length===1 ? identity(choices[0]) : "");}}>Compose</button>
    <ConfirmDialog open={selected!==undefined} title="Docker Compose" confirm="Choose YAML…"
      description="Select a trusted local file. Review the resolved services, dependencies and affected containers before confirming."
      blocked={!source} pending={pending ? "Waiting for Docker Compose…" : undefined}
      danger={!up} onClose={()=>select(undefined)} onConfirm={()=>void choose()}>
      <label>Runtime
        <Select aria-label="Compose runtime" disabled={pending} value={selected ?? ""} onChange={e=>select(e.target.value)}>
          <option value="">Choose runtime</option>
          {choices.map(s=><option key={identity(s)} value={identity(s)}>{s.label} · {s.connection?.socket}</option>)}
        </Select>
      </label>
      {(source?.engine==="podman" || source?.engine==="native") && <p>Requires the Docker Compose plugin. StackLab checks project membership against the selected Podman socket before making changes.</p>}
      <label>Action
        <Select aria-label="Compose action" disabled={pending} value={up?"up":"down"} onChange={e=>start(e.target.value==="up")}>
          <option value="up">Up · start services</option>
          <option value="down">Down · remove containers and network</option>
        </Select>
      </label>
      <p>{up ? "Use local images and loopback ports. Existing containers stay intact. Builds and host mounts are disabled." :
        "Container writable layers will be lost. Named volumes are retained."}</p>
    </ConfirmDialog>
  </>;
}

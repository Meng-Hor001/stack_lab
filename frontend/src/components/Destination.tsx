import type { Runtime } from "../domain/runtimes";
import { engine, engines, prefersDocker } from "../inventory";

/** Names the engine that receives something new, only when it is not the expected one. */
export function Destination({ target }: { target?: Runtime }) {
  if (!target || target.engine === "native" || prefersDocker && target.engine !== "remote" && target.engine !== "podman") return null;
  return <p role="note">{engine === "native" && !prefersDocker ? engines.native + " is not running, so this goes to " + target.label + "." : "This goes to " + target.label + "."}</p>;
}

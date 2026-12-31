import type { Runtime } from "../domain/runtimes";
import { engine, engines } from "../inventory";

/** Names the engine that receives something new, only when it is not StackLab Engine. */
export function Destination({ target }: { target?: Runtime }) {
  if (!target || target.engine === "native") return null;
  return <p role="note">{engine === "native" ? engines.native + " is not running, so this goes to " + target.label + "." : "This goes to " + target.label + "."}</p>;
}

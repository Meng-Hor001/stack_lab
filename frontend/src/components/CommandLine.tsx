import { useState } from "react";
import { Icon } from "./Icon";

export function CommandLine({ command }: { command: string }) {
  const [state, setState] = useState("");
  return <div className="command-line">
    <code>{command}</code>
    {state === "failed" && <small>Select the text to copy</small>}
    <button className="icon-btn" aria-label={"Copy " + command} title={state === "copied" ? "Copied" : "Copy"} onClick={async () => {
      try { await navigator.clipboard.writeText(command); setState("copied"); }
      catch { setState("failed"); }
      window.setTimeout(() => setState(""), 1800);
    }}><Icon name={state === "copied" ? "check" : "copy"} size={16}/></button>
  </div>;
}

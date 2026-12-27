import { useEffect, useRef } from "react";
import { Facts } from "../components/ConfirmDialog";
import type { Prompt } from "../ipc/client";
import "./ConfirmWindow.css";

/** The desktop opens this in a window of its own, so the main window cannot approve its own actions. */
export function ConfirmWindow({ prompt, answer }: { prompt:Prompt; answer:(accept:boolean)=>void }) {
  // A click meant for the window underneath must not answer a question that just appeared.
  const opened = useRef(performance.now());
  const choose = (accept:boolean) => { if (performance.now() - opened.current > 500) answer(accept); };
  useEffect(() => {
    const cancel = (event:KeyboardEvent) => { if (event.key === "Escape") answer(false); };
    window.addEventListener("keydown",cancel);
    return () => window.removeEventListener("keydown",cancel);
  },[answer]);
  return <main className="confirm-window" role="alertdialog" aria-labelledby="confirm-title" aria-describedby="confirm-text">
    <div className="sheet-body" data-tauri-drag-region>
      <h1 id="confirm-title" data-tauri-drag-region>{prompt.title}</h1>
      <div id="confirm-text">{prompt.lines.map((line,i) => <p key={i}>{line}</p>)}</div>
      {prompt.facts.length > 0 && <Facts items={prompt.facts}/>}
    </div>
    <div className="sheet-actions">
      <button autoFocus className="btn" onClick={() => choose(false)}>Cancel</button>
      <button className={"btn " + (prompt.danger ? "danger" : "primary")} onClick={() => choose(true)}>{prompt.action}</button>
    </div>
  </main>;
}

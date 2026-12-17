import { useEffect, useState } from "react";
import { isMaximized, resizeWindow, windowAction } from "../inventory";

const edges = ["North", "South", "East", "West", "NorthEast", "NorthWest", "SouthEast", "SouthWest"];

export function TitleBar() {
  const [maximized, maximizedChanged] = useState(false);
  const [error, report] = useState("");
  function sync() {
    void isMaximized().then(maximizedChanged).catch(() => {});
  }
  useEffect(() => {
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);
  async function perform(action: Parameters<typeof windowAction>[0]) {
    report("");
    try {
      await windowAction(action);
      if (action === "toggle_maximize") sync();
    } catch {
      report("Window action unavailable");
    }
  }
  const toggle = maximized ? "Restore" : "Maximize";
  return <div className="window-title">
    <div className="flex h-full flex-1 items-center gap-2 px-4 text-sm text-soft"
      onMouseDown={e => {
        if (e.button !== 0) return;
        void perform(e.detail === 2 ? "toggle_maximize" : "start_dragging");
      }}>
      <img draggable={false} src="/icons/mark.svg" alt=""/>StackLab
      {error && <small role="alert">{error}</small>}
    </div>
    <button aria-label="Minimize" title="Minimize" onClick={() => perform("minimize")}>
      <svg viewBox="0 0 16 16"><path d="M2 8h12"/></svg>
    </button>
    <button aria-label={toggle} title={toggle} onClick={() => perform("toggle_maximize")}>
      <svg viewBox="0 0 16 16">{maximized ? <path d="M5 5V2h9v9h-3M2 5h9v9H2z"/> : <rect x="3" y="3" width="10" height="10" rx="1"/>}</svg>
    </button>
    <button aria-label="Close window" title="Close" onClick={() => perform("close")}>
      <svg viewBox="0 0 16 16"><path d="M3 3l10 10M3 13 13 3"/></svg>
    </button>
    {!maximized && edges.map(direction => <i key={direction} aria-hidden="true" data-edge={direction}
      onMouseDown={e => { if (e.button === 0) void resizeWindow(direction).catch(() => report("Resize unavailable")); }}/>)}
  </div>;
}

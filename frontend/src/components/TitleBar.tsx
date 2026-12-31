import { Icon } from "./Icon";
import { useEffect, useState } from "react";
import { isMaximized, platform, resizeWindow, windowAction } from "../inventory";

const edges = ["North", "South", "East", "West", "NorthEast", "NorthWest", "SouthEast", "SouthWest"];

// macOS draws its own window buttons on the left. The green one opens full screen.
const native = platform === "macos";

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
  return <div className="window-title" data-native={native}>
    <div className="flex h-full flex-1 items-center gap-2 px-4 text-sm text-soft"
      onMouseDown={e => {
        if (e.button !== 0) return;
        void perform(e.detail === 2 ? "toggle_maximize" : "start_dragging");
      }}>
      <img src="/stacklab.svg" alt="StackLab" height="22" width="74" draggable={false}/>
      {error && <small role="alert">{error}</small>}
    </div>
    {!native && <><button aria-label="Minimize" title="Minimize" onClick={() => perform("minimize")}>
      <Icon name="minus" size={14}/>
    </button>
    <button aria-label={toggle} title={toggle} onClick={() => perform("toggle_maximize")}>
      {maximized ? <svg width="14" height="14" viewBox="0 0 16 16"><path d="M5 5V2h9v9h-3M2 5h9v9H2z"/></svg> : <Icon name="square" size={14}/>}
    </button>
    <button aria-label="Close window" title="Close" onClick={() => perform("close")}>
      <Icon name="close" size={14}/>
    </button></>}
    {!native && !maximized && edges.map(direction => <i key={direction} aria-hidden="true" data-edge={direction}
      onMouseDown={e => { if (e.button === 0) void resizeWindow(direction).catch(() => report("Resize unavailable")); }}/>)}
  </div>;
}

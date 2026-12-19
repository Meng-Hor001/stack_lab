import { useEffect } from "react";
import { Icon } from "./Icon";

export type Notice = { title: string; detail?: string; icon?: React.ComponentProps<typeof Icon>["name"]; tone?: "mint" | "amber" | "danger" };

export function Toast({ notice, dismiss }: { notice?: Notice | null; dismiss: () => void }) {
  useEffect(() => {
    if (!notice || notice.tone === "danger") return;
    const timer = window.setTimeout(dismiss, 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  return <div className="toast" data-tone={notice.tone ?? "mint"} role={notice.tone === "danger" ? "alert" : "status"}>
    <span className="toast-tile"><Icon name={notice.icon ?? (notice.tone && notice.tone !== "mint" ? "info" : "check")} size={18}/></span>
    <div><strong>{notice.title}</strong>{notice.detail && <small>{notice.detail}</small>}</div>
    <button className="icon-btn" aria-label="Dismiss notification" onClick={dismiss}><Icon name="close" size={14}/></button>
  </div>;
}

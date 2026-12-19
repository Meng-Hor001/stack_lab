import type { ReactNode } from "react";
import { Icon } from "./Icon";

/** Centered icon tile, title, hint and actions. Used by every empty or unavailable screen. */
export function PageState({ icon, title, children, actions, busy }: {
  icon: React.ComponentProps<typeof Icon>["name"]; title: string; children?: ReactNode; actions?: ReactNode; busy?: boolean;
}) {
  return <div className="page-state">
    <span className="state-tile"><Icon name={icon} size={32} className={busy ? "animate-spin" : ""}/></span>
    <h2 role="status">{title}</h2>
    {children && <p>{children}</p>}
    {actions && <div>{actions}</div>}
  </div>;
}

/** Thin mint line below a page heading while inventory is being read. */
export function ProgressLine({ active }: { active: boolean }) {
  return active ? <div className="progress-line" aria-hidden="true"/> : null;
}

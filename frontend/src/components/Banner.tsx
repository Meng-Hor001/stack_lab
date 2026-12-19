import type { ReactNode } from "react";
import { Icon } from "./Icon";

/** Full-width strip above a page. Use tone "danger" only for failures. */
export function PageBanner({ tone = "amber", title, children, action }: {
  tone?: "amber" | "mint" | "danger"; title?: string; children?: ReactNode; action?: ReactNode;
}) {
  return <div className="page-banner" data-tone={tone} role={tone === "danger" ? "alert" : "status"}>
    <Icon name="info" size={16}/>
    <div>{title && <strong>{title}</strong>}{children && <span>{children}</span>}</div>
    {action}
  </div>;
}

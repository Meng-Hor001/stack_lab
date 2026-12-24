import { useEffect, useRef, useState, type ReactNode } from "react";

/** A header menu. Its tools stay mounted while it is closed, because some of them own a dialog. */
export function HeadTools({ label, trigger, className = "icon-btn", disabled, children }: {
  label: string; trigger: ReactNode; className?: string; disabled?: boolean; children: ReactNode;
}) {
  const [open, toggle] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !root.current?.contains(event.target as Node)) toggle(false);
    };
    for (const type of ["pointerdown", "focusin", "keydown"]) document.addEventListener(type, dismiss);
    return () => { for (const type of ["pointerdown", "focusin", "keydown"]) document.removeEventListener(type, dismiss); };
  }, [open]);
  return <div ref={root} className="head-tools">
    <button className={className} aria-label={label} title={label} aria-expanded={open} disabled={disabled} onClick={() => toggle(!open)}>{trigger}</button>
    <div data-open={open} onClick={e => { if ((e.target as Element).closest("button")?.parentElement === e.currentTarget) toggle(false); }}>{children}</div>
  </div>;
}

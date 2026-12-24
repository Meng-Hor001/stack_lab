import { useRef, useState, type ReactNode } from "react";

/** A small menu under its button. A dialog, so it is never cut off by a scrolling parent. */
export function Popup({ label, trigger, className, disabled, opened, children }: {
  label: string; trigger: ReactNode; className?: string; disabled?: boolean; opened?: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [place, move] = useState({ left: 0, top: 0 });
  return <>
    <button className={className} aria-label={label} title={label} aria-haspopup="menu" disabled={disabled} onClick={e => {
      const box = e.currentTarget.getBoundingClientRect();
      move({ left: Math.max(8, Math.min(box.left, window.innerWidth - 328)), top: Math.min(box.bottom + 6, window.innerHeight - 280) });
      opened?.();
      dialog.current?.showModal();
    }}>{trigger}</button>
    <dialog ref={dialog} className="popup" aria-label={label} style={place} onClick={e => {
      if (e.target === e.currentTarget || (e.target as Element).closest("button")) e.currentTarget.close();
    }}>{children}</dialog>
  </>;
}

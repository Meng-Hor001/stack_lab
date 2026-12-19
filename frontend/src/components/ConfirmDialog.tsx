import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./Icon";

type Props = {
  open: boolean;
  title: string;
  description?: ReactNode;
  facts?: [string, ReactNode][];
  confirm: string;
  cancel?: string;
  danger?: boolean;
  /** Keeps the action disabled until the form inside is complete. */
  blocked?: boolean;
  /** Shown in place of the confirm label while the action runs. */
  pending?: string;
  /** Amber progress message while the engine has not answered yet. */
  waiting?: string;
  error?: string;
  children?: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
};

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return <dl className="sheet-facts">
    {items.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
  </dl>;
}

/** Native dialog with a title, optional facts and a raised footer with Cancel and one action. */
export function ConfirmDialog({ open, title, description, facts, confirm, cancel = "Cancel", danger, blocked, pending, waiting, error, children, onConfirm, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (open && !dialog?.open) dialog?.showModal();
    if (!open && dialog?.open) dialog.close();
  }, [open]);
  return <dialog ref={ref} className="sheet" aria-label={title}
    onCancel={event => { event.preventDefault(); if (!pending) onClose(); }}>
    {open && <>
      <div className="sheet-body">
        <h2>{title}</h2>
        {description && <p>{description}</p>}
        {facts && <Facts items={facts}/>}
        {children}
        {waiting && <div className="banner banner-amber" role="status"><Icon name="refresh" size={16} className="animate-spin"/>{waiting}</div>}
        {error && <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/>{error}</div>}
      </div>
      <div className="sheet-actions">
        <button autoFocus className="btn" disabled={!!pending} onClick={onClose}>{cancel}</button>
        <button className={"btn " + (danger ? "danger" : "primary")} disabled={!!pending || blocked} onClick={onConfirm}>{pending || confirm}</button>
      </div>
    </>}
  </dialog>;
}

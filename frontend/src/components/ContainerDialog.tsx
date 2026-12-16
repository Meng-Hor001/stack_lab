import type { FormEvent, RefObject } from "react";
import { label, type Container, type Action } from "../inventory";

type Props = {
  dialog: RefObject<HTMLDialogElement | null>;
  modal: Action | "create" | null;
  busy: boolean;
  close: () => void;
  submit: (event: FormEvent<HTMLFormElement>) => void;
  images: string[];
  row: Container | undefined;
  server: string;
  error: string;
};

export function ContainerDialog({ dialog, modal, busy, close, submit, images, row, server, error }: Props) {
  return (
    <dialog className="rounded-[10px] border border-edge bg-raised shadow-[0_12px_32px_#0007] [&_p]:mx-0 [&_p]:wrap-anywhere m-auto w-[410px] p-6 text-ink backdrop:bg-[#03090fb3] [&_label]:my-3.5 [&_label]:grid [&_label]:gap-1"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form key={modal} onSubmit={submit}>
        <h1>{modal && label(modal)} container</h1>
        {modal === "create" ? (
          <>
            <label>
              Container name
              <input
                required
                name="name"
                pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{1,127}"
                placeholder="orders-api"
              />
            </label>
            <label>
              Local image
              <select required name="image">
                <option value="">Select a local tag</option>
                {images.map((i) => (
                  <option key={i}>{i}</option>
                ))}
              </select>
            </label>
            <p>Optional TCP ports · 127.0.0.1</p>
            {["host", "target"].map((k, i) => (
              <label key={k}>
                {i ? "Container" : "Host"} port
                <input type="number" min="1" max="65535" name={k} />
              </label>
            ))}
            <p>Creates a stopped container without pulling an image.</p>
          </>
        ) : (
          <>
            <p>
              {row?.name} · {row?.id.slice(0, 12)}
            </p>
            <p>Local Docker · {server}</p>
            <p>
              {modal === "remove"
                ? "The writable layer will be lost. Volumes are retained."
                : modal === "start"
                  ? "Run the configured process."
                  : "Active connections may be interrupted."}
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button disabled={busy} className="primary">
            {busy ? "Working…" : modal && label(modal)}
          </button>
        </div>
      </form>
    </dialog>
  );
}

import type { desktopClient } from "./client.ts";
import { commandError } from "./errors.ts";

type Client = Pick<ReturnType<typeof desktopClient>, "terminalOpen" | "terminalControl">;
type Spec = Parameters<Client["terminalOpen"]>[1];
type Action = Parameters<Client["terminalControl"]>[1];

// A tab can be closed while Docker is still starting, or the first prompt can
// arrive before the command resolves. Keep both cases local to this connection.
export function connectShell(client: Client, id: string, spec: Spec, events: {
  ready: () => void;
  write: (bytes: Uint8Array, parsed: () => void) => void;
  ended: (message: string) => void;
}) {
  let closed = false;
  let session = "";
  let outstanding = 0;
  let input = Promise.resolve();

  function close() {
    if (closed) return;
    closed = true;
    if (session) void client.terminalControl(session, {kind:"close"}).catch(() => {});
  }
  function failed(error: unknown) {
    if (closed) return;
    close();
    events.ended(commandError(error).message);
  }
  async function send(action: Action) {
    if (!closed && session) await client.terminalControl(session, action);
  }

  const opening = client.terminalOpen(id, spec, chunk => {
    if (closed) return;
    if (chunk === null) {
      closed = true;
      events.ended("Session ended");
      return;
    }
    events.write(new Uint8Array(chunk), () => {
      void opening.then(() => send({kind:"ack"})).catch(failed);
    });
  }).then(key => {
    session = key;
    if (closed) return client.terminalControl(key, {kind:"close"});
    events.ready();
  }).catch(failed);

  return {
    close,
    resize(cols: number, rows: number) {
      void opening.then(() => send({kind:"resize",cols,rows})).catch(failed);
    },
    type(data: string) {
      if (closed || !session || !data) return;
      if (data.length + outstanding > 65536) {
        failed(Error("Input exceeded 64 KiB. Reconnect and paste smaller amounts."));
        return;
      }
      outstanding += data.length;
      // Serialize keystrokes so independent IPC promises cannot reorder them.
      input = input.then(async () => {
        for (let i = 0; i < data.length && !closed;) {
          let end = Math.min(i + 2048, data.length);
          if (end < data.length && /[\uD800-\uDBFF]/.test(data[end-1])) end--;
          await send({kind:"input",data:data.slice(i,end)});
          i = end;
        }
        outstanding -= data.length;
      }).catch(failed);
    },
  };
}

import { readHosts, remoteTarget, sameHost, type RemoteHost, type RemoteStatus, type RemoteTarget } from "../domain/remote.ts";

const key = "stacklab.remote.v1";
const paused = "stacklab.remote.paused";
type Action = { kind: "status" } | { kind: "disconnect" } | { kind: "connect"; target: RemoteTarget };

/** Saved hosts stay on this device, most recently connected first. They never contain a secret. */
export function remoteSession(win: Window, call: (action: Action) => Promise<RemoteStatus | null>) {
  let opening: Promise<void> | undefined;
  const hosts = () => readHosts(win.localStorage?.getItem(key));
  const store = (next: RemoteHost[]) => win.localStorage?.setItem(key, JSON.stringify(next.slice(0, 20)));
  async function connect(host: RemoteHost) {
    const target = remoteTarget(host);
    const status = await call({ kind: "connect", target });
    const saved = { ...host, host: target.ssh.host, user: target.ssh.user, socket: target.socket,
      port: target.ssh.port ? String(target.ssh.port) : "" };
    store([saved, ...hosts().filter(other => !sameHost(other, saved))]);
    win.sessionStorage?.removeItem(paused);
    return status;
  }
  return {
    hosts, connect,
    status: () => call({ kind: "status" }),
    async disconnect() {
      await call({ kind: "disconnect" });
      win.sessionStorage?.setItem(paused, "yes");
    },
    forget(host: RemoteHost) { store(hosts().filter(other => !sameHost(other, host))); },
    available: () => hosts().length > 0 && win.sessionStorage?.getItem(paused) !== "yes",
    /** Reopens the last host after a restart or a lost connection, unless the user disconnected it. */
    async resume() {
      if (win.sessionStorage?.getItem(paused) === "yes") return;
      opening ??= (async () => {
        const [last] = hosts();
        if (last && !(await call({ kind: "status" }))?.connected) await connect(last);
      })().finally(() => { opening = undefined; });
      await opening;
    },
  };
}

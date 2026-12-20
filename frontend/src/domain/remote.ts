export type RemoteHost = { host: string; user: string; port: string; socket: string; key: string; fingerprint: string };
export type RemoteTarget = {
  ssh: { host: string; user: string; port: number | null; folder: ""; key?: string; fingerprint?: string };
  socket: string;
};
export type RemoteStatus = { host: string; socket: string; version: string; connected: boolean };

export const blankHost: RemoteHost = { host: "", user: "", port: "", socket: "/var/run/docker.sock", key: "", fingerprint: "" };

/** Matches the address the backend reports, so a saved host can be recognized as connected. */
export function remoteAddress({ host, user, port }: Pick<RemoteHost, "host" | "user" | "port">) {
  return (user ? user + "@" : "") + (host.includes(":") ? "[" + host + "]" : host) + (port ? ":" + port : "");
}

export const sameHost = (a: RemoteHost, b: RemoteHost) => remoteAddress(a) === remoteAddress(b) && a.socket === b.socket;

/** The backend validates again. These messages point at the field to correct. */
export function remoteTarget(draft: RemoteHost): RemoteTarget {
  const host = draft.host.trim(), user = draft.user.trim(), socket = draft.socket.trim();
  if (!/^[A-Za-z0-9_.:][A-Za-z0-9_.:-]*$/.test(host) || host.length > 253)
    throw Error("Enter a hostname, SSH alias or IP address. Enter the username separately.");
  if (!/^([A-Za-z0-9_.][A-Za-z0-9_.-]*)?$/.test(user) || user.length > 128) throw Error("Enter a valid SSH username, or leave it blank.");
  if (draft.port && !(/^[0-9]{1,5}$/.test(draft.port) && Number(draft.port) >= 1 && Number(draft.port) <= 65535))
    throw Error("Enter a port from 1 to 65535, or leave it blank.");
  if (socket.length > 100 || !/^(\/[A-Za-z0-9._-]+)+$/.test(socket) || /\/\.{1,2}(\/|$)/.test(socket))
    throw Error("Enter the absolute path of the Docker socket on the remote host.");
  return { socket, ssh: { host, user, port: draft.port ? Number(draft.port) : null, folder: "",
    ...(draft.key ? { key: draft.key, fingerprint: draft.fingerprint } : {}) } };
}

/** A command the user can run to review the host key with their own SSH client. */
export function sshCommand(draft: RemoteHost) {
  const { ssh } = remoteTarget(draft);
  return ["ssh", ...(ssh.key ? ["-i ~/.ssh/" + ssh.key] : []), ...(ssh.port ? ["-p " + ssh.port] : []),
    (ssh.user ? ssh.user + "@" : "") + ssh.host].join(" ");
}

export function readHosts(saved: string | null | undefined): RemoteHost[] {
  try {
    const rows: unknown = JSON.parse(saved ?? "[]");
    if (!Array.isArray(rows)) return [];
    return rows.slice(0, 20).filter((row): row is RemoteHost => {
      if (!row || !Object.keys(blankHost).every(key => typeof row[key] === "string")) return false;
      try { remoteTarget(row); return true; } catch { return false; }
    });
  } catch { return []; }
}

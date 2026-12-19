import type { Resources } from "./resources";
import type { Method, Reply } from "./requests";

export type HostMetrics = {
  cores: number | null; cpu: number | null; rx: number | null; tx: number | null;
  memory: [number, number] | null; disk: [number, number] | null;
};

export type Activity = { workspace: string; server: string; method: Method; target: string; status: number; ms: number; bytes: number };
export function activity(workspace: string, server: string, method: Method, reply: Reply): Activity {
  let url: URL;
  try { url = new URL(reply.url); } catch {
    return { workspace, server, method, target: "[redacted]", status: reply.status, ms: reply.ms, bytes: reply.bytes };
  }
  // Only the known health route can be shown in full. Never expose user paths or queries here.
  const target = url.origin + (url.pathname === "/health" ? "/health" : "");
  return { workspace, server, method, target, status: reply.status, ms: reply.ms, bytes: reply.bytes };
}

export function rate(value: number | null | undefined) {
  if (value == null) return "—";
  if (value < 1000) return Math.round(value) + " B/s";
  return value < 500000 ? Math.round(value / 1000) + " KB/s" : (value / 1e6).toFixed(1) + " MB/s";
}

export function capacity(pair: HostMetrics["memory"]) {
  if (!pair || !pair[1]) return { value: "—", percent: null };
  const [used, total] = pair;
  const size = (n: number) => Number((n / 1e9).toFixed(n < 1e10 ? 1 : 0));
  return { value: size(used) + " / " + size(total) + " GB", percent: used / total * 100 };
}

export function bridgeInfo(data?: Resources) {
  if (!data) return "Waiting for inventory";
  const bridges = data.networks.filter(n => n.driver === "bridge");
  const bridge = bridges.find(n => !n.builtin) ?? bridges[0];
  if (!bridge) return "No bridge network";
  const count = data.references?.filter(r => Object.values(r.networks).some(n => n.network_id === bridge.id)).length;
  const label = bridge.builtin ? "Built-in bridge" : bridge.name;
  return label + " · " + (count == null ? "Attachments unavailable" :
    (count || "No") + " attached container" + (count === 1 ? "" : "s"));
}

export const gib = (bytes: number) => (bytes / 2 ** 30).toFixed(1);

/** Rates on the Overview are always KiB/s so receive and transmit stay comparable. */
export function kib(bytes: number) {
  const value = bytes / 1024;
  return value < 1000 ? value.toFixed(1) : Math.round(value).toLocaleString("en-US");
}

/** Smallest round axis maximum above the value that divides into three whole steps. */
export function scaleMax(value: number) {
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, value))));
  return [3, 6, 9, 15, 30].map(step => step * unit).find(step => step >= value)!;
}

/** Monotone-looking curve: horizontal control points between neighbouring samples. */
export function smoothPath(points: number[][]) {
  const n = (v: number) => Number(v.toFixed(1));
  return points.map(([x, y], i) => {
    if (!i) return "M" + n(x) + " " + n(y);
    const [px, py] = points[i - 1], middle = n((px + x) / 2);
    return "C" + [middle, n(py), middle, n(y), n(x), n(y)].join(" ");
  }).join("");
}

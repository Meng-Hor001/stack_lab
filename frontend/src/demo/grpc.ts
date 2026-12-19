export type RpcMethod = { name: string; stream: boolean; input: string; sample: string };
export type RpcSchema = { package: string; service: string; source: string; methods: RpcMethod[] };
export type RpcReply = { code: number; status: string; ms: string; body: string; trailers: [string, string][] };

/** The only address the gRPC demo answers for. Every other address behaves like an unreachable server. */
export const rpcAddress = "grpc.stacklab.test:443";
const sample = '{\n  "orderId": "1"\n}';
export const orders = (source: string): RpcSchema => ({ package: "stacklab.orders.v1", service: "OrderService", source, methods: [
  { name: "GetOrder", stream: false, input: "GetOrderRequest", sample },
  { name: "WatchOrder", stream: true, input: "WatchOrderRequest", sample },
] });

export function simulateRpc(address: string, message: string): RpcReply {
  let id: unknown;
  try { id = JSON.parse(message)?.orderId; } catch { throw Error("Invalid JSON. Check the request message."); }
  if (typeof id !== "string" || !id) throw Error("orderId needs a text value.");
  if (address !== rpcAddress) return { code: 4, status: "DEADLINE_EXCEEDED", ms: "5 s", body: "", trailers: [] };
  if (id !== "1") return { code: 5, status: "NOT_FOUND", ms: "28 ms", body: "", trailers: [["x-request-id", "qa-grpc-032"]] };
  return { code: 0, status: "OK", ms: "28 ms", body: JSON.stringify({ orderId: id, state: "READY" }, null, 2), trailers: [["x-request-id", "qa-grpc-031"]] };
}
export const streamStates = ["QUEUED", "READY"];

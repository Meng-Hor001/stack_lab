import type { Reply } from "./requests.ts";

export const emptyChecks = { status:"", milliseconds:"", header:"", pointer:"", expected:"" };
export type Checks = typeof emptyChecks;

export function readPointer(reply: Reply, pointer: string): unknown {
  if (reply.truncated || reply.binary) throw Error("Expected a complete JSON response.");
  let value: unknown = JSON.parse(reply.body);
  if (pointer && (!pointer.startsWith("/") || /~(?![01])/.test(pointer))) throw Error();
  for (const token of pointer.split("/").slice(1)) {
    const key = token.replaceAll("~1","/").replaceAll("~0","~");
    if (!value || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value,key)
      || (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(key))) {
      value = undefined;
      break;
    }
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

export function evaluateChecks(reply: Reply, checks: Checks) {
  const results: {label:string; passed:boolean}[] = [];
  function add(label:string, passed:boolean) { results.push({label, passed}); }
  const {status,milliseconds,header,pointer,expected} = checks;
  if (status) add("Status " + reply.status, /^[1-5]\d\d$/.test(status) && Number(status) === reply.status);
  if (milliseconds) add("Duration " + reply.ms + " ms", /^\d+$/.test(milliseconds) && reply.ms <= Number(milliseconds));
  if (header) add("Header present", reply.headers.some(([name]) => name.toLowerCase() === header.trim().toLowerCase()));
  if (pointer || expected) {
    if (reply.truncated || reply.binary) add("JSON requires a complete text response", false);
    else {
      try {
        const value = readPointer(reply,pointer);
        const want: unknown = JSON.parse(expected);
        if (want !== null && typeof want === "object") throw Error();
        add(value === undefined ? "JSON path missing" : "JSON value matches", value === want);
      } catch { add("Check response JSON, pointer and expected scalar", false); }
    }
  }
  return results;
}

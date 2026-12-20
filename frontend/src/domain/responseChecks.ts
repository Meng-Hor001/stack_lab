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
  if (status) add("Status " + reply.status + " · expected " + (/^[1-5]\d\d$/.test(status)?status:"100–599"), /^[1-5]\d\d$/.test(status) && Number(status) === reply.status);
  if (milliseconds) add("Duration " + reply.ms + " ms · maximum "+(/^\d+$/.test(milliseconds)?milliseconds:"?")+" ms", /^\d+$/.test(milliseconds) && Number.isSafeInteger(Number(milliseconds)) && reply.ms <= Number(milliseconds));
  if (header) add("Header present", reply.headers.some(([name]) => name.toLowerCase() === header.trim().toLowerCase()));
  if (pointer || expected) {
    if (reply.truncated || reply.binary) add("JSON requires a complete text response", false);
    else {
      try {
        const value = readPointer(reply,pointer);
        const want: unknown = JSON.parse(expected);
        if ((typeof want==="number" && (!Number.isFinite(want)||(Number.isInteger(want)&&!Number.isSafeInteger(want)))) || (want !== null && typeof want === "object")) throw Error();
        add(value === undefined ? "JSON path missing" : "JSON value matches", value === want);
      } catch { add("Check response JSON, pointer and expected scalar", false); }
    }
  }
  return results;
}

export function checkProblem(checks:Checks) {
  const {status,milliseconds,header,pointer,expected}=checks;
  if(status && !/^[1-5]\d\d$/.test(status))return "Expected status must be 100–599.";
  if(milliseconds && (!/^\d+$/.test(milliseconds)||!Number.isSafeInteger(Number(milliseconds))))
    return "Use whole milliseconds for the time limit.";
  if(header && !/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(header.trim()))return "Enter a header name without a value.";
  if(pointer && (!pointer.startsWith("/")||/~(?![01])/.test(pointer)))return "Start the JSON pointer with / and escape ~ as ~0.";
  if(pointer || expected){
    try {
      const value:unknown=JSON.parse(expected);
      if(value!==null && typeof value==="object")throw Error();
      if(typeof value==="number" && (!Number.isFinite(value) || (Number.isInteger(value)&&!Number.isSafeInteger(value))))
        return "Use a safely representable JSON number.";
    }catch{return 'Enter a JSON scalar, such as "ready", 42, true or null.';}
  }
}

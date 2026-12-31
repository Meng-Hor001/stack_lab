import type { Reply } from "./requests.ts";
import { readPointer } from "./responseChecks.ts";

/** One rule for a value in the response. A request can have many, next to its basic checks. */
export type ResponseTest = { from: "json" | "header" | "body" | "status" | "time"; path: string; op: TestOp; value: string };
export const testOps = { equals: "equals", not: "is not", contains: "contains", above: "is above", below: "is below", type: "has type", exists: "exists", missing: "does not exist" };
export type TestOp = keyof typeof testOps;
export const testSources = { status: "Status", time: "Time in ms", json: "JSON value", header: "Header", body: "Whole body" };
export const valueTypes = ["string", "number", "boolean", "array", "object", "null"];
export const testLimit = 50;
export const newTest = (): ResponseTest => ({ from: "json", path: "", op: "equals", value: "" });
export const hasPath = (from: ResponseTest["from"]) => from === "json" || from === "header";
/** The rules that make sense for each part of the response. */
export const opsFor = (from: ResponseTest["from"]): TestOp[] => from === "json" ? Object.keys(testOps) as TestOp[] :
  from === "status" ? ["equals", "not", "above", "below"] : from === "time" ? ["below", "above"] : from === "header" ? ["equals", "not", "contains", "above", "below", "exists", "missing"] : ["contains", "equals", "not"];
export const needsValue = (op: TestOp) => op !== "exists" && op !== "missing";

/** Accepts data.items[0].id as well as /data/items/0/id. */
export function toPointer(path: string) {
  const text = path.trim();
  if (!text || text === "$") return "";
  if (text.startsWith("/")) return text;
  return "/" + text.replace(/^\$\.?/, "").replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean)
    .map(part => part.replaceAll("~", "~0").replaceAll("/", "~1")).join("/");
}

export function validTest(test: unknown): test is ResponseTest {
  const t = test as ResponseTest;
  return !!t && typeof t === "object" && Object.keys(t).length === 4 && Object.hasOwn(testSources, t.from) && Object.hasOwn(testOps, t.op) &&
    typeof t.path === "string" && t.path.length <= 512 && typeof t.value === "string" && t.value.length <= 2048;
}
/** Why a test cannot run yet. */
export function testProblem(test: ResponseTest) {
  if (test.from === "header" && !/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(test.path.trim())) return "Enter a header name.";
  if (test.from === "json" && /~(?![01])/.test(toPointer(test.path))) return "Write ~ as ~0 in the path.";
  if (test.from === "status" && !/^[1-5]\d\d$/.test(test.value.trim())) return "Enter a status such as 200.";
  if ((test.op === "above" || test.op === "below") && (!test.value.trim() || !Number.isFinite(Number(test.value)))) return "Enter a number to compare with.";
  if (test.op === "type" && !valueTypes.includes(test.value)) return "Choose a type.";
  if (test.op === "contains" && !test.value) return "Enter the text to look for.";
}

const kindOf = (value: unknown) => value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
const written = (value: unknown) => typeof value === "string" ? value : JSON.stringify(value) ?? "nothing";
const short = (text: string) => text.length > 60 ? text.slice(0, 60) + "…" : text;

export function runTest(reply: Reply, test: ResponseTest): { label: string; passed: boolean } {
  const place = test.from === "status" ? "Status" : test.from === "time" ? "Time in ms" : test.from === "body" ? "Body" : test.from === "header" ? "Header " + test.path.trim() : test.path.trim() || "JSON";
  const name = place + " " + testOps[test.op] + (needsValue(test.op) ? " " + short(test.value || "empty text") : "");
  const fail = (reason: string) => ({ label: name + ". " + reason, passed: false });
  const problem = testProblem(test);
  if (problem) return fail(problem);
  if ((reply.binary || reply.truncated) && (test.from === "json" || test.from === "body")) return fail("The complete text response is needed.");
  let value: unknown;
  if (test.from === "status") value = reply.status;
  else if (test.from === "time") value = reply.ms;
  else if (test.from === "body") value = reply.body;
  else if (test.from === "header") value = reply.headers.find(([key]) => key.toLowerCase() === test.path.trim().toLowerCase())?.[1];
  else try { value = readPointer(reply, toPointer(test.path)); } catch { return fail("The response is not JSON."); }
  if (test.op === "missing") return value === undefined ? { label: name, passed: true } : fail("It is " + short(written(value)) + ".");
  if (value === undefined) return fail("It is not in the response.");
  const text = written(value);
  const passed = test.op === "exists" ? true : test.op === "type" ? kindOf(value) === test.value :
    test.op === "equals" ? same(value, test.value) : test.op === "not" ? !same(value, test.value) :
    test.op === "contains" ? Array.isArray(value) ? value.some(item => same(item, test.value)) : text.includes(test.value) :
    typeof value === "object" || !text.trim() || !Number.isFinite(Number(text)) ? false : test.op === "above" ? Number(text) > Number(test.value) : Number(text) < Number(test.value);
  return passed ? { label: name, passed } : fail("It is " + (test.op === "type" ? kindOf(value) : short(text) || "empty") + ".");
}
/** Text matches as typed. Numbers, true, null, lists and objects match by their JSON value. */
function same(value: unknown, expected: string) {
  if (typeof value === "string") return value === expected;
  try { return JSON.stringify(value) === JSON.stringify(JSON.parse(expected)); } catch { return false; }
}

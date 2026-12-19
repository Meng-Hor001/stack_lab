import { methods, originOf, type Method, type Reply } from "./requests.ts";

export type Operation = { method: Method; path: string; names: string[]; summary?: string };
export type OperationDraft = { method: Method; url: string };
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

function pathItem(root: unknown, item: unknown) {
  const seen = new Set<string>();
  while (object(item) && Object.hasOwn(item, "$ref")) {
    const ref = item.$ref;
    if (typeof ref !== "string" || !ref.startsWith("#/") || ref.length > 512 ||
        seen.size >= 8 || seen.has(ref)) return;
    seen.add(ref);
    item = root;
    for (const token of ref.slice(2).split("/")) {
      const key = token.replaceAll("~1", "/").replaceAll("~0", "~");
      if (!object(item) || !Object.hasOwn(item, key)) return;
      item = item[key];
    }
  }
  return object(item) ? item : undefined;
}

const placeholder = /\{([A-Za-z_][\w.-]{0,63})\}/g;
export function previewSchema(reply: Reply) {
  const origin = originOf(reply.url);
  if (!origin || reply.binary || reply.truncated || reply.body.length > 1_048_576)
    throw Error("Use a complete JSON response up to 1,048,576 characters.");
  let doc: unknown;
  try { doc = JSON.parse(reply.body); }
  catch { throw Error("The response is not valid JSON."); }
  if (!object(doc) || typeof doc.openapi !== "string" ||
      !/^3\.[01]\.\d+$/.test(doc.openapi) || !object(doc.paths))
    throw Error("Expected OpenAPI 3.0 or 3.1 JSON with a paths object.");
  const operations: Operation[] = [];
  let skipped = 0;
  for (const [path, value] of Object.entries(doc.paths)) {
    const item = pathItem(doc, value);
    const simple = path.replace(placeholder, "x");
    if (!item || path.length > 1024 || !/^\/[\w./~-]*$/.test(simple) ||
        simple.includes("//") || simple.split("/").some(s => s === "." || s === "..")) {
      skipped++;
      continue;
    }
    const names = [...new Set(Array.from(path.matchAll(placeholder), m => m[1]))];
    let found = false;
    for (const method of methods) {
      const op = item[method.toLowerCase()];
      if (!object(op) || Object.hasOwn(op, "$ref") || names.length > 16) continue;
      if (operations.length >= 500) throw Error("Preview supports up to 500 operations.");
      const summary = typeof op.summary === "string" ? op.summary.replace(/[\x00-\x20]+/g, " ").trim().slice(0, 80) : "";
      operations.push({ method, path, names, ...(summary ? { summary } : {}) });
      found = true;
    }
    if (!found || Object.hasOwn(item, "trace")) skipped++;
  }
  const info = object(doc.info) ? doc.info : {};
  const title = typeof info.title === "string" ? info.title.replace(/[\x00-\x20]+/g, " ").trim().slice(0, 72) : "";
  return { origin, operations, skipped, title: title || "Imported API", version: doc.openapi.split(".").slice(0, 2).join(".") };
}

/** True for a loopback HTTP address, the only place the import page fetches a schema from. */
export function loopback(url: string) {
  const origin = originOf(url);
  return !!origin && /^(?:127(?:\.\d{1,3}){3}|localhost|\[::1\])$/.test(new URL(origin).hostname);
}

export function operationDraft(origin: string, op: Operation, values: string[]): OperationDraft {
  const path = op.path.replace(placeholder, (_, name: string) => {
    const value = values[op.names.indexOf(name)];
    if (!value || !/^[\w.~-]{1,128}$/.test(value) || value === "." || value === "..")
      throw Error("Enter a simple value for " + name + " (letters, digits, - . _ ~).");
    return value;
  });
  const url = origin + path;
  if (originOf(url) !== origin || new URL(url).pathname !== path || url.length > 2048)
    throw Error("Unsupported operation URL.");
  return { method: op.method, url };
}

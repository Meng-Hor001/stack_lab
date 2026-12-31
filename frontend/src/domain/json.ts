import { jsonProblem, type JsonProblem } from "./jsonProblem.ts";

// Only change whitespace. Re-serializing parsed JSON can round IDs or drop duplicate keys.
export function prettyJson(body: string) {
  if (body.length > 256_000) return;
  try { JSON.parse(body); } catch { return; }
  let indent = "";
  let output = "";
  for (const [token] of body.matchAll(/"(?:[^"\\]|\\.)*"|\{\s*\}|\[\s*\]|[{}[\],:]|[^\s{}[\],:"]+/g)) {
    if (token === "{" || token === "[") {
      if (indent.length >= 80) return;
      indent += "  ";
      output += token + "\n" + indent;
    } else if (token === "}" || token === "]") {
      indent = indent.slice(2);
      output += "\n" + indent + token;
    } else if (token === ",") output += ",\n" + indent;
    else output += token === ":" ? ": " : token;
    if (output.length > 1_000_000) return;
  }
  return output;
}

export function minifyJson(text: string) {
  try { JSON.parse(text); } catch { return; }
  // Remove whitespace only outside strings, preserving duplicate keys and numeric tokens.
  return text.replace(/"(?:[^"\\]|\\.)*"|\s+/g, part => part.startsWith('"') ? part : "");
}

/** Hides each unquoted {{variable}} behind a text value of the same length, so the rest can be checked and arranged. */
function maskVariables(text: string) {
  const names: string[] = [];
  if (text.includes("\uE000")) return { text, names };
  return { names, text: text.replace(/"(?:[^"\\\n]|\\.)*"|\{\{\s*\$?[\w.-]+\s*\}\}/g, part => part.startsWith('"') ? part : (names.push(part), '"' + "\uE000".repeat(part.length - 2) + '"')) };
}
export function arrangeJson(text: string, change: (text: string) => string | undefined) {
  const { text: masked, names } = maskVariables(text);
  return change(masked)?.replace(/"\uE000+"/g, part => names.shift() ?? part);
}

export type JsonCheck = { state: "empty" | "valid" | "later" | "invalid"; text: string; line?: number; problem?: JsonProblem };
export function checkJson(text: string): JsonCheck {
  if (!text.trim()) return { state: "empty", text: "Empty body" };
  const { text: masked, names } = maskVariables(text);
  const any = names.length > 0 || /\{\{\s*\$?[\w.-]+\s*\}\}/.test(text);
  try { JSON.parse(masked); return { state: "valid", text: any ? "Valid JSON, variables filled on send" : "Valid JSON" }; } catch { /* Explained below. */ }
  // An unquoted variable can hold any part of the body, so the text may still become valid.
  if (names.length) return { state: "later", text: "Checked on send, after variables are filled" };
  const problem = jsonProblem(text);
  if (!problem) return { state: "invalid", text: "Invalid JSON" };
  const line = text.slice(0, problem.offset).split("\n").length;
  return { state: "invalid", text: "Line " + line + ": " + problem.message, line, problem };
}

/** Repairs what can be repaired without guessing: commas, quotes, comments and closing brackets. */
export function repairJson(text: string) {
  for (let i = 0; i < 200; i++) {
    const fix = jsonProblem(text)?.fix;
    if (!fix) break;
    text = text.slice(0, fix.start) + fix.insert + text.slice(fix.end);
  }
  return text;
}

/** Moves the selected lines in or out by one step. */
export function shiftLines(text: string, start: number, end: number, out: boolean) {
  const from = text.lastIndexOf("\n", start - 1) + 1;
  const last = end > start && text[end - 1] === "\n" ? end - 1 : end;
  const next = text.indexOf("\n", last), to = next < 0 ? text.length : next;
  const lines = text.slice(from, to).split("\n").map(line => out ? line.replace(/^(?: {1,2}|\t)/, "") : line && "  " + line);
  return { from, to, insert: lines.join("\n") };
}

export function jsonNewline(text: string, cursor: number) {
  const before = text.slice(0, cursor);
  const indent = before.slice(before.lastIndexOf("\n")+1).match(/^[ \t]*/)![0];
  const close = before.endsWith("{") ? "}" : before.endsWith("[") ? "]" : "";
  const prefix = "\n" + indent + (close ? "  " : "");
  const suffix = close && text[cursor] === close ? "\n" + indent : "";
  return { insert: prefix + suffix, cursor: cursor + prefix.length };
}

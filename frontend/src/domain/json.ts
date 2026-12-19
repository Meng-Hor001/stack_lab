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

export function jsonStatus(text: string) {
  if (!text.trim()) return "Enter a JSON value";
  if (/\{\{\s*[\w.-]+\s*\}\}/.test(text)) return "Variables checked on send";
  try { JSON.parse(text); return "Valid JSON"; }
  catch (error) {
    const message = (error as Error).message;
    const offset = /position (\d+)/.exec(message)?.[1];
    const location = /line (\d+) column (\d+)/.exec(message);
    if (location) return `Invalid JSON · Ln ${location[1]}, Col ${location[2]}`;
    if (offset || /unexpected end/i.test(message)) {
      const lines = text.slice(0, offset ? Number(offset) : text.length).split("\n");
      return `Invalid JSON · Ln ${lines.length}, Col ${lines.at(-1)!.length + 1}`;
    }
    return "Invalid JSON";
  }
}

export function jsonNewline(text: string, cursor: number) {
  const before = text.slice(0, cursor);
  const indent = before.slice(before.lastIndexOf("\n")+1).match(/^[ \t]*/)![0];
  const close = before.endsWith("{") ? "}" : before.endsWith("[") ? "]" : "";
  const prefix = "\n" + indent + (close ? "  " : "");
  const suffix = close && text[cursor] === close ? "\n" + indent : "";
  return { insert: prefix + suffix, cursor: cursor + prefix.length };
}

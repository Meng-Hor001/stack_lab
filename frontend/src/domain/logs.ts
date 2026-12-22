import { matchesRequestId } from "./requests.ts";

// The runtime's stamp. Docker writes UTC ("Z"); Podman writes the local offset, such as "+07:00".
const runtimeStamp = /^(?:(\d{4}-\d\d-\d\dT)?(\d\d:\d\d:\d\d(?:[.,]\d+)?)(Z|[+-]\d\d:?\d\d)?\s+)?/;
// Many programs print their own stamp before the level: Log4j "[2026-12-17 12:56:35,377] ERROR",
// Spring "2026-12-17T12:56:50.310Z ERROR 1 ---" and PostgreSQL "2026-12-22 03:44:09.633 UTC [48] FATAL:".
const levelled = /^(\[?\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:[.,]\d+)?(?:Z|[+-]\d\d:?\d\d)?(?: (?:UTC|GMT|[+-]\d\d))?\]?\s+(?:\[\d+\]\s+)?)?\[?(TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|FATAL|CRITICAL|PANIC|LOG)\]?:?\s+/i;

/** The log panel shows UTC, so convert stamps that carry another offset. */
function utc(date:string|undefined, time:string, zone:string|undefined) {
  if (!date || !zone || zone === "Z" || /^[+-]00:?00$/.test(zone)) return time;
  const [whole, fraction] = time.split(/[.,]/);
  const at = Date.parse(date + whole + zone.slice(0,3) + ":" + zone.slice(-2));
  return Number.isNaN(at) ? time : new Date(at).toISOString().slice(11,19) + (fraction ? "." + fraction : "");
}

function classify(line:string) {
  const text = line.replace(/ ?\[(?:stdout|stderr)\]$/, "");
  const stamp = runtimeStamp.exec(text)!;
  const body = text.slice(stamp[0].length);
  const [head = "", own = "", level] = levelled.exec(body) ?? [];
  // PostgreSQL writes LOG in capitals; a message that merely starts with "log" has no level.
  const name = level && !(level.toUpperCase() === "LOG" && level !== "LOG") ? level.toUpperCase() : undefined;
  const severity = !name ? "unknown" : /ERROR|FATAL|CRITICAL|PANIC/.test(name) ? "error" :
    /WARN/.test(name) ? "warn" : /DEBUG|TRACE/.test(name) ? "debug" : "info";
  return {stamp, name, severity, body, head, own};
}

export function parseLog(line:string) {
  const {stamp:[, date, time, zone], name, severity, body, head, own} = classify(line);
  // Only the runtime stamp and the level move out; the program's own stamp stays in the message.
  return {time: time && utc(date, time, zone), name, severity, message: name ? own + body.slice(head.length) : body};
}

export function filterLogs(lines:string[], search:string, stream:string, severity:string) {
  const query = search.trim().toLowerCase();
  return lines.filter(line => (!stream || line.endsWith("["+stream+"]")) &&
    (!severity || classify(line).severity === severity) &&
    (!query || line.toLowerCase().includes(query)));
}

export function correlate(lines:string[], id?:string, windowOnly=false) {
  const matches = id ? lines.filter(line => matchesRequestId(line,id)) : [];
  const exact = matches.length > 0 && !windowOnly;
  return {exact,count:matches.length,lines:exact ? matches : lines};
}

// Suppress the entire line so quoted values, cookies and adjacent fields stay together.
const sensitive = /(?:authorization|cookie|password|passwd|pwd|secret|token|api[-_ ]?key|private[-_ ]?key|session[-_ ]?id|signature)["']?\s*[:=]|\b(?:bearer|basic)\s+\S|\b[a-z][\w+.-]*:\/\/[^\s/]+@|\b(?:gh[pousr]_|github_pat_|sk-)[\w-]{8,}/i;

export function snapshotLogs(lines:string[]) {
  let hidden = 0;
  let privateKey = false;
  const safe = lines.map(line => {
    if (/-----BEGIN .*PRIVATE KEY-----/.test(line)) privateKey = true;
    if (privateKey || sensitive.test(line)) {
      if (/-----END .*PRIVATE KEY-----/.test(line)) privateKey = false;
      hidden++;
      return "[REDACTED]";
    }
    return line.replace(/\?[^\s]+/g,"?[REDACTED]");
  });
  return {safe,hidden};
}

export function logDocument(lines:string[], format:"txt"|"json") {
  const document = JSON.stringify({format:"stacklab-logs-v1",type:format,lines},null,2);
  return {document, preview:format==="txt" ? lines.join("\n") : document,
    tooLarge:new TextEncoder().encode(document).length > 4*1024*1024};
}

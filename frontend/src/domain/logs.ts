import { matchesRequestId } from "./requests.ts";

const pattern = /^(?:(\d{4}-\d\d-\d\dT)?(\d\d:\d\d:\d\d(?:[.,]\d+)?)Z?\s+)?(?:\[?(TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|FATAL|CRITICAL)\]?:?\s+)?(.*)$/is;

export function parseLog(line:string) {
  const text = line.replace(/ ?\[(?:stdout|stderr)\]$/, "");
  const [, , time, level, message] = pattern.exec(text) ?? [];
  const name = level?.toUpperCase();
  const severity = !name ? "unknown" : /ERROR|FATAL|CRITICAL/.test(name) ? "error" :
    /WARN/.test(name) ? "warn" : /DEBUG|TRACE/.test(name) ? "debug" : "info";
  return {time,name,severity,message:message ?? text};
}

export function filterLogs(lines:string[], search:string, stream:string, severity:string) {
  const query = search.trim().toLowerCase();
  return lines.filter(line => (!stream || line.endsWith("["+stream+"]")) &&
    (!severity || parseLog(line).severity === severity) &&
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

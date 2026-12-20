import { parseLog } from "../domain/logs";

/** One log line split into time, level and message. The text itself is never changed. */
export function LogLine({ line }: { line: string }) {
  const stderr = line.endsWith("[stderr]");
  const {time,name,message,severity} = parseLog(line);
  const tone = severity === "error" ? "danger" : severity === "warn" ? "amber" : name ? "mint" : stderr ? "amber" : "";
  return <div className="log-line" data-tone={tone}>
    {time && <time title={line.slice(0, 30).split(" ")[0]}>{time.slice(0, 12)}</time>}
    {name && <b>{name}</b>}<span>{message}</span>
  </div>;
}

const pattern = /^(?:(\d{4}-\d\d-\d\dT)?(\d\d:\d\d:\d\d(?:[.,]\d+)?)Z?\s+)?(?:\[?(TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|FATAL|CRITICAL)\]?:?\s+)?(.*)$/is;

/** One log line split into time, level and message. The text itself is never changed. */
export function LogLine({ line }: { line: string }) {
  const stderr = line.endsWith("[stderr]");
  const text = line.replace(/ ?\[(?:stdout|stderr)\]$/, "");
  const [, , time, level, message] = pattern.exec(text) ?? [];
  const name = level?.toUpperCase();
  const tone = name ? /ERROR|FATAL|CRITICAL/.test(name) ? "danger" : /WARN/.test(name) ? "amber" : "mint" : stderr ? "amber" : "";
  return <div className="log-line" data-tone={tone}>
    {time && <time title={line.slice(0, 30).split(" ")[0]}>{time.slice(0, 12)}</time>}
    {name && <b>{name}</b>}<span>{message ?? text}</span>
  </div>;
}

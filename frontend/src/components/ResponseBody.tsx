import { useMemo } from "react";

function format(body: string) {
  try {
    // Preserve numeric precision, duplicate keys and the original text for other payloads.
    const parsed = JSON.parse(body);
    if (parsed && typeof parsed === "object" && Object.keys(parsed).length === 1 &&
        typeof parsed.status === "string" && /^\s*\{\s*"status"\s*:\s*"(?:[^"\\]|\\.)*"\s*\}\s*$/.test(body)) {
      return { text: JSON.stringify(parsed, null, 2), json: true };
    }
    return { text: body, json: true };
  } catch {
    return { text: body || "(empty response)", json: false };
  }
}

export function ResponseBody({ body, demo }: { body: string; demo: boolean }) {
  const { text, json } = useMemo(() => format(body), [body]);
  return <>
    <div className="flex items-center gap-2 px-5 flex-none h-[38px] text-soft text-base">
      Body<code className="ml-auto">{json ? "JSON" : "Text"}</code>
    </div>
    <pre className="overflow-auto px-5 text-base leading-6 [&_span]:inline">
      {text.split("\n").map((line, index) => {
        const pair = json && line.match(/^(\s*"[^"]+"):\s*(".*")(,?)$/);
        return <div key={index}>
          <i className="mr-[22px] inline-block text-muted not-italic">{index + 1}</i>
          {pair ? <><em className="text-[#98bcff] not-italic">{pair[1]}</em>: <span className="text-mint">{pair[2]}</span>{pair[3]}</> : line}
        </div>;
      })}
    </pre>
    <footer>{demo ? "application/json" : json ? "JSON response" : "Text response"}</footer>
  </>;
}

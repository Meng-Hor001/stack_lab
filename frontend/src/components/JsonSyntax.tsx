import "./JsonSyntax.css";

// Keep the original tokens and whitespace so the editor caret stays aligned.
export function jsonSyntax(text: string) {
  const tokens = text.split(/("(?:[^"\\\n]|\\.)*"|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}[\]]|[:,])/g);
  if (tokens.length > 24000) return text;
  return tokens.map((token, i) => {
    if (i % 2 === 0) return token;
    const kind = token.startsWith('"')
      ? (!tokens[i+1].trim() && tokens[i+2] === ":" ? "key" : "string")
      : token === "null" ? "null"
      : token === "true" || token === "false" ? "boolean"
      : token === "," || token === ":" ? "separator"
      : "{}[]".includes(token) ? "bracket" : "number";
    return <i key={i} className={"json-" + kind}>{token}</i>;
  });
}

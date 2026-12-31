import "./JsonSyntax.css";

// Keep the original tokens and whitespace so the editor caret stays aligned.
const variable = /(\{\{\s*\$?[\w.-]+\s*\}\})/;
export function jsonSyntax(text: string, variables = false) {
  const tokens = text.split(variables ? /("(?:[^"\\\n]|\\.)*"|\{\{\s*\$?[\w.-]+\s*\}\}|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}[\]]|[:,])/g : /("(?:[^"\\\n]|\\.)*"|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}[\]]|[:,])/g);
  if (tokens.length > 24000) return text;
  return tokens.map((token, i) => {
    if (i % 2 === 0) return token;
    if (variables && token.startsWith("{{")) return <i key={i} className="json-variable">{token}</i>;
    const kind = token.startsWith('"')
      ? (!tokens[i+1].trim() && tokens[i+2] === ":" ? "key" : "string")
      : token === "null" ? "null"
      : token === "true" || token === "false" ? "boolean"
      : token === "," || token === ":" ? "separator"
      : "{}[]".includes(token) ? "bracket" : "number";
    return <i key={i} className={"json-" + kind}>{variables && token.startsWith('"') ? token.split(variable).map((part, n) => n % 2 ? <i key={n} className="json-variable">{part}</i> : part) : token}</i>;
  });
}

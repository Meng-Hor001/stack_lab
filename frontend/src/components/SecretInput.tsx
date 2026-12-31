import { useState, type ComponentProps } from "react";
import { Icon } from "./Icon";

/** A password field that can show what was typed. It starts hidden every time. */
export function SecretInput(props: Omit<ComponentProps<"input">, "type">) {
  const [shown, show] = useState(false);
  const label = shown ? "Hide" : "Show";
  return <span className="secret-input">
    <input autoComplete="new-password" spellCheck={false} {...props} type={shown ? "text" : "password"}/>
    <button type="button" className="icon-btn" aria-label={label + " what you typed"} title={label} onClick={() => show(!shown)}><Icon name={shown ? "eyeOff" : "eye"} size={16}/></button>
  </span>;
}

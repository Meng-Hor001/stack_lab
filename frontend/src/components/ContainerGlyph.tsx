import type { CSSProperties } from "react";
import { imageLogo } from "../domain/imageLogo";
import { logos } from "../domain/logos";
import { Icon } from "./Icon";

/** The logo of a well-known image, or a plain icon for any other image. */
export function ContainerGlyph({ image, running, icon = "cube" }: { image: string; running?: boolean; icon?: "cube" | "stacks" }) {
  const name = imageLogo(image);
  if (!name) return <span className="glyph" data-running={running}><Icon name={icon} size={icon === "cube" ? 16 : 18}/></span>;
  const [dark, light, path] = logos[name];
  return <span className="glyph" data-logo={name} style={{ "--logo-dark": "#" + dark, "--logo-light": "#" + light } as CSSProperties}>
    <svg width={20} height={20} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={path}/></svg></span>;
}

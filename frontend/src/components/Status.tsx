import { label } from "../inventory";

export function Status({ state }: { state: string }) {
  return <span className="state-badge" data-state={state}>{label(state)}</span>;
}

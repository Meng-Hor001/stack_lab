import { label } from "../inventory";

export function Status({ state, failed = false }: { state: string; failed?: boolean }) {
  return <span className="state-badge" data-state={failed ? "failed" : state}>{failed ? "Failed" : label(state)}</span>;
}

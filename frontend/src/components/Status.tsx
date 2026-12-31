import { label } from "../inventory";

export function Status({ state, failed = false, doing }: { state: string; failed?: boolean; /** What is happening to it now, such as Stopping… */ doing?: string }) {
  return <span className="state-badge" data-state={doing ? "changing" : failed ? "failed" : state}>{doing ?? (failed ? "Failed" : label(state))}</span>;
}

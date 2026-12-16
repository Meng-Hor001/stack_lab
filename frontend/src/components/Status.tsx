import { label } from "../inventory";

export function Status({ state }: { state: string }) {
  return (
    <span className={state === "running" ? "text-mint" : "text-muted"}>
      <img
        alt=""
        src={"/icons/" + (state === "running" ? "running" : "stopped") + ".svg"}
      />
      {label(state)}
    </span>
  );
}

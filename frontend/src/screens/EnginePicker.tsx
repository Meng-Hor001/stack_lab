import { useEffect, useState } from "react";
import { engines, engineState, inspectEngine, selectEngine, type EngineReport } from "../inventory";

const options = [
  ["native", "Keep containers and images separate with rootless Podman."],
  ["kiri", "Use the containers and images in your existing Kiri engine."],
  ["local", "Connect through the system Docker socket."],
] as const;
type Choice = typeof options[number][0];

export function EnginePicker() {
  const [selected, choose] = useState<Choice>("native");
  const [reports, update] = useState<Partial<Record<Choice, EngineReport | null>>>({});
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    update({});
    for (const [key] of options) {
      inspectEngine(key).catch(() => null).then(report => {
        if (current) update(previous => ({ ...previous, [key]: report }));
      });
    }
    return () => { current = false; };
  }, [attempt]);
  const { kiri, local } = reports;
  const shared = kiri?.resolved && kiri.resolved === local?.resolved;
  const report = reports[selected];
  return <main className="col-span-full row-span-full grid h-screen place-items-center overflow-auto bg-canvas p-8 text-ink">
    <section className="w-full max-w-2xl">
      <div className="mb-3 font-semibold tracking-widest text-mint">STACKLAB</div>
      <h1 className="text-3xl">Choose your container engine</h1>
      <p className="mx-0 mb-6 text-soft">We’ll remember your choice. You can switch anytime in Engine Center.</p>
      <fieldset className="grid gap-3">
        <legend className="sr-only">Container engine</legend>
        {options.map(([key, description]) => {
          const result = reports[key];
          const status = result ? engineState(result).status : result === null ? "Unavailable" : "Checking…";
          return <label key={key} className={`flex cursor-pointer items-center gap-4 rounded-xl border p-5 ${selected === key ? "border-mint bg-raised" : "border-edge bg-panel hover:bg-raised"}`}>
            <input type="radio" name="engine" className="size-4 shrink-0 accent-mint" checked={selected === key} onChange={() => choose(key)} />
            <div className="flex-1">
              <div className="flex items-center justify-between gap-3">
                <h2>{engines[key]}</h2>
                <span className={result?.server ? "text-mint" : "text-soft"}>{status}</span>
              </div>
              <div className="mt-1 text-soft">{description}</div>
              {result && <div className="mt-2 break-all font-mono text-sm text-muted">{result.socket}</div>}
            </div>
          </label>;
        })}
      </fieldset>
      <div className="my-4 min-h-12 text-soft" aria-live="polite">
        {shared && <div>Kiri and Local Docker share {kiri.resolved}. Both show the same containers.</div>}
        {report !== undefined && !report?.server && <div>{selected === "native"
          ? "Continue to Engine Center to review setup and start the engine."
          : "You can continue offline or start the engine and check again."}</div>}
      </div>
      <div className="flex justify-between">
        <button onClick={() => retry(n => n + 1)}>Check again</button>
        <button className="h-10 bg-mint px-6 font-semibold text-field enabled:hover:bg-[#a2efd9]" onClick={() => selectEngine(selected, selected === "native" && !report?.server)}>{selected === "native" && !report?.server ? "Set up StackLab" : "Continue"}</button>
      </div>
    </section>
  </main>;
}

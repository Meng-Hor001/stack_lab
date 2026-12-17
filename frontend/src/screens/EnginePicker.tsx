import { useEffect, useState } from "react";
import { dockerDesktop, engines, engineState, inspectEngine, selectEngine, type EngineReport } from "../inventory";

const profiles = [
  ["native", "Keep containers and images separate with rootless Podman."],
  ["kiri", "Use the containers and images in your existing Kiri engine."],
  ["local", "Connect through the system Docker socket."],
] as const;
const options = dockerDesktop ? profiles.filter(([key]) => key === "local") : profiles;
type Choice = typeof profiles[number][0];

export function EnginePicker() {
  const [selected, choose] = useState<Choice>(dockerDesktop ? "local" : "native");
  const [review, showReview] = useState(false);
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
  const ready = report && engineState(report).reachable;
  const setup = selected === "native" && !ready;
  return <main className="col-span-full row-span-full grid h-screen place-items-center overflow-auto bg-canvas p-8 text-ink">
    <section className="w-full max-w-2xl">
      <div className="mb-3 font-semibold tracking-widest text-mint">STACKLAB · STEP {review ? 2 : 1} OF 2</div>
      <h1 className="text-3xl">{review ? "Review your connection" : "Set up local runtimes"}</h1>
      <p className="mx-0 mb-6 text-soft">All reachable runtimes appear together in Containers. Choose one below to review its setup.</p>
      {review ? <section className="rounded-xl border border-edge bg-panel p-5" aria-live="polite">
        <h2>{engines[selected]} · {report ? engineState(report).status : report === null ? "Unavailable" : "Checking…"}</h2>
        {report?.socket && <code className="block mt-2 break-all">{report.socket}</code>}
        {report?.checks.map((item, index) => <div key={index} className="mt-3">
          <span className={item.ok ? "text-mint" : "text-danger"}>{item.ok ? "✓" : "!"}</span> {item.name}
          {!item.ok && item.problem && <div className="text-soft break-words">{item.problem}</div>}
        </div>)}
        {report?.error && <p className="mx-0 text-danger">{report.error}</p>}
        {ready ? <p className="mx-0">Container actions affect this engine. Selecting it does not start or stop any containers.</p>
          : <p className="mx-0">{dockerDesktop ? "Start Docker Desktop with Linux containers, then check again." : setup ? "Review the setup steps in Engine Center before installing tools." : "Start the selected service and check your socket access."}</p>}
      </section> : <fieldset className="grid gap-3">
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
              <div className="mt-1 text-soft">{dockerDesktop ? "Use Docker Desktop with Linux containers." : description}</div>
              {result && <div className="mt-2 break-all font-mono text-sm text-muted">{result.socket}</div>}
            </div>
          </label>;
        })}
      </fieldset>}
      <div className="my-4 min-h-12 text-soft" aria-live="polite">
        {shared && <div>Kiri and Local Docker share {kiri.resolved}. Both show the same containers.</div>}
        {report !== undefined && !report?.server && <div>{selected === "native"
          ? "Continue to Engine Center to review setup and start the engine."
          : "You can continue offline or start the engine and check again."}</div>}
      </div>
      <div className="flex gap-3">
        {review && <button onClick={() => showReview(false)}>Back</button>}
        {review && setup && <button onClick={() => selectEngine(selected)}>Skip setup</button>}
        <button onClick={() => retry(n => n + 1)}>Check again</button>
        <button className="ml-auto h-10 bg-mint px-6 font-semibold text-field enabled:hover:bg-[#a2efd9]"
          disabled={review && report === undefined}
          onClick={() => review ? selectEngine(selected, setup) : showReview(true)}>
          {!review ? "Review connection" : setup ? "Set up StackLab" : "Open all containers"}
        </button>
      </div>
    </section>
  </main>;
}

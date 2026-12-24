import { useState } from "react";
import { Icon } from "../components/Icon";
import { platform, selectEngine, switchDemo } from "../inventory";
import { commandError } from "../ipc/errors";
import { setupEngine, setupMessages, type SetupStep } from "../state/setupEngine";
import { EnginePicker } from "./EnginePicker";
import "./Welcome.css";

const steps: [SetupStep, string, string][] = [
  ["check", "Check this computer", "Looks for the parts StackLab Engine needs."],
  ["install", "Install missing parts", {
    linux: "Asks for your administrator password. Skipped if nothing is missing.",
    windows: "Downloads about 150 MB. If WSL 2 is missing, Windows asks for administrator approval and may need a restart.",
    macos: "Downloads the tools for a private Linux virtual machine. No administrator password is needed.",
  }[platform]],
  ["start", "Start StackLab Engine", {
    linux: "Runs under your own user account, separate from any Docker you already have.",
    windows: "Runs in its own WSL 2 environment, separate from Docker Desktop.",
    macos: "The first start downloads Linux and Docker, about 1 GB. It runs separately from Docker Desktop.",
  }[platform]],
];

/** The intro, or setup progress when `reached` lists the steps begun so far. */
export function WelcomePage({ reached, error, setup, demo, connect }: {
  reached?: SetupStep[]; error?: string; setup: () => void; demo: () => void; connect: () => void;
}) {
  const current = steps.findIndex(([key]) => key === reached?.at(-1));
  const percent = Math.round((current + .5) / steps.length * 100);
  return <main className="welcome">
    <div className="welcome-intro">
      <img src="/icons/mark.svg" width="72" height="72" alt=""/>
      <h1>{reached ? "Setting up StackLab" : "Welcome to StackLab"}</h1>
      <p className="welcome-lead">{reached ? "This can take a few minutes. Keep StackLab open until it finishes." :
        "Run websites, databases and APIs on this computer without installing each one. Every app gets its own container. Set up once to start."}</p>
      {reached ? <>
        <div className="welcome-progress" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <div style={{ width: percent + "%" }}/></div>
        <p className="welcome-status" role="status">{setupMessages[steps[current][0]]}</p>
      </> : <>
        {error && <div className="banner banner-danger" role="alert"><Icon name="info" size={18}/>
          <div><strong>Setup did not finish</strong>{error}</div></div>}
        <div className="welcome-actions">
          <button className="btn primary" onClick={setup}>Set up StackLab</button>
          <button className="btn" onClick={demo}>Explore demo</button>
        </div>
        <p className="welcome-note">The demo uses sample containers and changes nothing on your computer.</p>
        <p className="welcome-existing">Already use Docker or Podman?
          <button onClick={connect}>Connect your engine<Icon name="chevron" size={14}/></button></p>
      </>}
    </div>
    <section className="welcome-steps" aria-labelledby="setup-steps">
      <h2 id="setup-steps">{reached ? "Setup steps" : "What setup does"}</h2>
      <ol>{steps.map(([key, title, detail], i) => {
        const state = !reached ? undefined : i === current ? "active" : i > current ? "waiting" : "done";
        const label = state === "active" ? "In progress" : state === "waiting" ? "Waiting" : reached?.includes(key) ? "Done" : "Skipped";
        return <li key={key} data-state={state} aria-current={state === "active" ? "step" : undefined}>
          <div className="welcome-marker" aria-hidden="true"><b>{state === "done" ? <Icon name="check" size={16}/> : i + 1}</b></div>
          <div><h3>{title}{state && <small>{label}</small>}</h3><p>{detail}</p></div>
        </li>;
      })}</ol>
    </section>
  </main>;
}

/** First launch. */
export function Welcome() {
  const [connecting, connect] = useState(false);
  const [reached, reach] = useState<SetupStep[]>();
  const [error, fail] = useState("");
  async function setup() {
    fail("");
    try {
      const ready = await setupEngine(step => reach(previous => [...previous ?? [], step]));
      selectEngine("native", !ready);
    } catch (reason) {
      const failure = commandError(reason);
      if (failure.code !== "cancelled") fail(failure.message);
      reach(undefined);
    }
  }
  if (connecting) return <EnginePicker dismiss={() => connect(false)}/>;
  return <WelcomePage reached={reached} error={error} setup={() => void setup()} demo={() => switchDemo(true)} connect={() => connect(true)}/>;
}

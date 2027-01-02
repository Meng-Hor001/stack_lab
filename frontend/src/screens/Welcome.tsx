import { useState } from "react";
import { Icon } from "../components/Icon";
import { openLocalPort, platform, rememberEngine, selectEngine, switchDemo } from "../inventory";
import { commandError } from "../ipc/errors";
import { useExistingDocker, type ExistingDocker } from "../state/existingDocker";
import { nothingYet, startFirstContainer, type FirstContainer } from "../state/firstContainer";
import { setupEngine, setupMessages, type SetupStep } from "../state/setupEngine";
import { EnginePicker } from "./EnginePicker";
import "./Welcome.css";

const steps: [SetupStep | "first", string, string][] = [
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
  ["first", "Run your first container", "A small website to try. You can skip it, and delete it at any time."],
];
/** The last step comes after setup and is a choice. */
const setupSteps = steps.length - 1;

const existing = [
  ["Your Docker stays as it is", "StackLab opens it and changes nothing by itself."],
  ["Everything you have is here", "Containers, images, volumes and networks, also those you make in a terminal."],
  ["New things go there too", "Compose files use the networks and volumes that already exist."],
];

type First = { busy?: string; made?: FirstContainer };

function Steps({ current, reached, choice }: { current: number; reached?: SetupStep[]; choice?: boolean }) {
  return <section className="welcome-steps" aria-labelledby="setup-steps">
    <h2 id="setup-steps">{reached ? "Setup steps" : "What setup does"}</h2>
    <ol>{steps.map(([key, title, detail], i) => {
      const state = !reached ? undefined : i === current ? "active" : i > current ? "waiting" : "done";
      const label = state === "active" ? choice ? "Your choice" : "In progress" : state === "waiting" ? "Waiting" : key === "first" || reached?.includes(key) ? "Done" : "Skipped";
      return <li key={key} data-state={state} aria-current={state === "active" ? "step" : undefined}>
        <div className="welcome-marker" aria-hidden="true"><b>{state === "done" ? <Icon name="check" size={16}/> : i + 1}</b></div>
        <div><h3>{title}{state && <small>{label}</small>}</h3><p>{detail}</p></div>
      </li>;
    })}</ol>
  </section>;
}

/** The intro, or setup progress when `reached` lists the steps begun so far. */
export function WelcomePage({ reached, error, first, docker, setup, demo, connect, start, open, visit, use }: {
  reached?: SetupStep[]; error?: string; first?: First; docker?: ExistingDocker; use: () => void; setup: () => void; demo: () => void; connect: () => void;
  start: () => void; open: () => void; visit: () => void;
}) {
  const current = first ? setupSteps : steps.findIndex(([key]) => key === reached?.at(-1));
  const percent = Math.round((current + .5) / setupSteps * 100);
  if (first) return <main className="welcome">
    <div className="welcome-intro">
      <img src="/icons/mark.svg" width="72" height="72" alt=""/>
      <h1>{first.made ? "Your first container is running" : "StackLab is ready"}</h1>
      <p className="welcome-lead">{first.made ? "It is a small website on this computer. You find " + first.made.name + " under Containers, where you can stop, edit or delete it."
        : "Start a small website to see how it works. StackLab downloads it and runs it in its own container."}</p>
      {first.busy ? <p className="welcome-status" role="status"><Icon name="refresh" size={14}/>{first.busy}</p> : <>
        {error && <div className="banner banner-danger" role="alert"><Icon name="info" size={18}/>
          <div><strong>The website did not start</strong>{error}</div></div>}
        <div className="welcome-actions">
          {first.made ? <><button className="btn primary" onClick={visit}>Open the website</button>
            <button className="btn" onClick={open}>Go to StackLab</button></> : <>
            <button className="btn primary" onClick={start}>{error ? "Try again" : "Start my first container"}</button>
            <button className="btn" onClick={open}>Skip</button></>}
        </div>
        {first.made && <p className="welcome-note">Its address is localhost:{first.made.port}</p>}
      </>}
    </div>
    <Steps current={first.made ? steps.length : current} reached={reached ?? []} choice={!first.busy && !first.made}/>
  </main>;
  if (docker?.ready && !reached) return <main className="welcome">
    <div className="welcome-intro">
      <img src="/icons/mark.svg" width="72" height="72" alt=""/>
      <h1>Docker found</h1>
      <p className="welcome-lead">StackLab uses the Docker you already have. Your containers, images, volumes and networks are ready. There is nothing to set up.</p>
      {error && <div className="banner banner-danger" role="alert"><Icon name="info" size={18}/>
        <div><strong>Setup did not finish</strong>{error}</div></div>}
      <div className="welcome-actions">
        <button className="btn primary" onClick={use}>Open my containers</button>
        <button className="btn" onClick={demo}>Explore demo</button>
      </div>
      <p className="welcome-existing">Want a second engine, apart from your Docker?
        <button onClick={setup}>Set up StackLab Engine<Icon name="chevron" size={14}/></button></p>
    </div>
    <section className="welcome-steps" aria-labelledby="setup-steps">
      <h2 id="setup-steps">How it works</h2>
      <ol>{existing.map(([title, detail], i) => <li key={title}>
        <div className="welcome-marker" aria-hidden="true"><b>{i + 1}</b></div>
        <div><h3>{title}</h3><p>{detail}</p></div></li>)}</ol>
    </section>
  </main>;
  return <main className="welcome">
    <div className="welcome-intro">
      <img src="/icons/mark.svg" width="72" height="72" alt=""/>
      <h1>{reached ? "Setting up StackLab" : "Welcome to StackLab"}</h1>
      <p className="welcome-lead">{reached ? "This can take a few minutes. Keep StackLab open until it finishes." :
        "Run websites, databases and APIs on this computer without installing each one. Every app gets its own container. Set up once to start."}</p>
      {reached ? <>
        <div className="welcome-progress" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <div style={{ width: percent + "%" }}/></div>
        <p className="welcome-status" role="status">{setupMessages[steps[current][0] as SetupStep]}</p>
      </> : <>
        {error && <div className="banner banner-danger" role="alert"><Icon name="info" size={18}/>
          <div><strong>Setup did not finish</strong>{error}</div></div>}
        {docker && !docker.ready && <div className="banner banner-amber" role="status"><Icon name="info" size={18}/>
          <div><strong>You already have Docker</strong>{docker.reason} StackLab connects to it by itself, so you do not need to set up anything.</div></div>}
        <div className="welcome-actions">
          <button className="btn primary" onClick={setup}>Set up StackLab</button>
          <button className="btn" onClick={demo}>Explore demo</button>
        </div>
        <p className="welcome-note">The demo uses sample containers and changes nothing on your computer.</p>
        <p className="welcome-existing">Already use Docker or Podman?
          <button onClick={connect}>Connect your engine<Icon name="chevron" size={14}/></button></p>
      </>}
    </div>
    <Steps current={current} reached={reached}/>
  </main>;
}

/** First launch. Ends with a running container or in the app. */
export function Welcome() {
  const [connecting, connect] = useState(false);
  const [reached, reach] = useState<SetupStep[]>();
  const [error, fail] = useState("");
  const [first, offer] = useState<First>();
  const docker = useExistingDocker(!reached && !connecting);
  async function setup() {
    fail("");
    try {
      const ready = await setupEngine(step => reach(previous => [...previous ?? [], step]));
      // Setting up a second engine next to a running Docker is a choice for that engine.
      if (docker?.ready) rememberEngine("native", true);
      // Someone who already has containers knows how this works.
      if (!ready || !await nothingYet().catch(() => false)) { selectEngine("native", !ready); return; }
      rememberEngine("native");
      offer({});
    } catch (reason) {
      const failure = commandError(reason);
      if (failure.code !== "cancelled") fail(failure.message);
      reach(undefined);
    }
  }
  async function start() {
    fail("");
    offer({ busy: "Getting ready…" });
    try { offer({ made: await startFirstContainer(busy => offer({ busy })) }); }
    catch (reason) {
      const failure = commandError(reason);
      if (failure.code !== "cancelled") fail(failure.message);
      offer({});
    }
  }
  if (connecting) return <EnginePicker dismiss={() => connect(false)}/>;
  return <WelcomePage reached={reached} error={error} setup={() => void setup()} demo={() => switchDemo(true)} connect={() => connect(true)}
    docker={docker} use={() => selectEngine("local")} first={first} start={() => void start()} open={() => selectEngine("native")}
    visit={() => void openLocalPort(first!.made!.port).catch(reason => fail(commandError(reason).message))}/>;
}

import { desktop, demo, engine, selectEngine } from "../inventory";
import type { Page } from "../domain/resources";
import { Icon } from "./Icon";
import { PageState } from "./PageState";

/** A small app to try first. `port` is where it answers inside its container. */
export type Starter = { name: string; title: string; about: string; image: string; port?: number };
const starters: Starter[] = [
  { name: "website", title: "Website", about: "A sample web page to open in your browser.", image: "nginx:alpine", port: 80 },
  { name: "test-api", title: "Test API", about: "Answers every request, so you can try the API client.", image: "traefik/whoami:v1.11", port: 80 },
  { name: "redis", title: "Redis", about: "A small, fast data store that other apps use.", image: "redis:7-alpine" },
];

type Props = {
  busy: boolean; connected: boolean; compose: boolean; filtered: boolean; total: number;
  /** What StackLab is doing now, such as downloading an app. */
  working: string; begin: (starter: Starter) => void; create: () => void;
  retry: () => void; clear: () => void; navigate: (page: Page) => void; error: string;
};

export function EmptyInventory({ busy, connected, compose, filtered, total, working, begin, create, retry, clear, navigate, error }: Props) {
  const preview = !desktop && !demo;
  if (busy) return <PageState icon="refresh" busy title={working || "Checking containers…"}>{working.startsWith("Downloading") && "The first download can take a few minutes."}</PageState>;
  if (preview) return <PageState icon="cube" title="Explore StackLab" actions={<a className="btn primary" href="?demo=1">Open demo</a>}>
    Open the demo to try StackLab with sample data. Local runtimes are available in the desktop app.</PageState>;
  if (!connected) return <PageState icon="server" title="No engine connected" actions={<>
      {desktop && engine === "local" && <button className="btn primary" onClick={() => selectEngine("native")}>
        Use StackLab Engine</button>}
      <button className="btn primary" onClick={() => navigate("Engine Center")}>Open Engine Center</button>
      <button className="btn" onClick={retry}>Refresh</button></>}>
    {error || "The engine is the program that runs your containers. Start or connect one in Engine Center."}</PageState>;
  if (filtered) return <PageState icon="search" title="No results for this filter" actions={<button className="btn" onClick={clear}>Clear filter</button>}>
    {compose && !total ? "Start a Compose project on a connected runtime, then refresh this list." : "Clear the filter to see all " + total + " containers."}</PageState>;
  return <div className="starters">
    <h2 role="status">No containers yet</h2>
    <p>A container runs one app, such as a website or a database, without installing it on your computer. Pick one to try.</p>
    <ul>{starters.map(starter => <li key={starter.name}>
      <span className="glyph"><Icon name="cube" size={18}/></span>
      <div><h3>{starter.title}</h3><small>{starter.about}</small></div>
      <button className="btn" aria-label={"Try " + starter.title} onClick={() => begin(starter)}>Try it</button></li>)}</ul>
    <p>The first time, StackLab downloads the app from Docker Hub. You can delete it at any time.</p>
    <div><button className="btn primary" onClick={create}>Create container</button>
      <button className="btn" onClick={retry}>Refresh</button></div>
  </div>;
}

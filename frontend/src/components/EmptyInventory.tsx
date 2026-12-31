import { desktop, demo, engine, selectEngine } from "../inventory";
import type { Page } from "../domain/resources";
import { PageState } from "./PageState";

type Props = {
  busy: boolean; connected: boolean; compose: boolean; filtered: boolean; total: number;
  /** What StackLab is doing now, such as downloading an app. */
  working: string;
  retry: () => void; clear: () => void; navigate: (page: Page) => void; error: string;
};

export function EmptyInventory({ busy, connected, compose, filtered, total, working, retry, clear, navigate, error }: Props) {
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
    {compose && !total ? "Start a Compose project on a connected engine, then refresh this list." : "Clear the filter to see all " + total + " containers."}</PageState>;
  return <div className="empty-logo"><img src="/stacklab.svg" alt="StackLab" width="202" height="60" draggable={false}/>
    <span className="sr-only" role="status">No containers yet</span></div>;
}

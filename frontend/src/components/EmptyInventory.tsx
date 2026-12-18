import { desktop, demo } from "../inventory";
import type { Page } from "../domain/resources";
import { Icon } from "./Icon";

type Props = {
  busy: boolean; connected: boolean; compose: boolean; filtered: boolean; hasImages: boolean;
  retry: () => void; clear: () => void; create: () => void; navigate: (page: Page) => void;
  error: string;
};

export function EmptyInventory({ busy, connected, compose, filtered, hasImages, retry, clear, create, navigate, error }: Props) {
  const preview = !desktop && !demo;
  const title = busy ? "Checking containers…" : preview ? "Explore StackLab" :
    !connected ? "No runtime connected" : filtered ? "No matching containers" :
    compose ? "No Compose projects" : "No containers yet";
  const hint = preview ? "Open the demo to try StackLab with sample data. Local runtimes are available in the desktop app." :
    !connected ? "Check your runtime in Engine Center, then refresh the container list." :
    filtered ? "Try a different search or clear the status filter." :
    compose ? "Start a Compose project on a connected runtime, then refresh this list." :
    hasImages ? "Create your first container from a local image." : "Pull an image to create your first container.";
  return <div className="inventory-empty">
    <div className="empty-art"><Icon name={busy ? "refresh" : !connected ? "server" : filtered ? "search" : compose ? "compose" : "cube"}
      size={38} className={busy ? "animate-spin" : ""}/></div>
    <h2 role="status">{title}</h2>
    {!busy && <>
      <p>{hint}</p>
      <div>
        {preview ? <a href="?demo=1">Open demo</a> :
          !connected ? <button className="primary" onClick={() => navigate("Engine Center")}>Open Engine Center</button> :
          filtered ? <button onClick={clear}>Clear filters</button> :
          !compose && <button className="primary" onClick={hasImages ? create : () => navigate("Images")}>
            {hasImages ? "Create container" : "Browse images"}</button>}
        {!filtered && !preview && <button onClick={retry}><Icon name="refresh" size={15}/>Refresh</button>}
      </div>
      {error && !preview && <details><summary>Connection details</summary><p>{error}</p></details>}
    </>}
  </div>;
}

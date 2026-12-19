import type { FormEvent } from "react";
import { desktop, demo, dockerDesktop, engine, selectEngine } from "../inventory";
import type { Page } from "../domain/resources";
import { Icon } from "./Icon";
import { PageState } from "./PageState";
import { Select } from "./Select";

type Source = { engine: string; label: string; images: string[]; images_unavailable?: boolean };
type Props = {
  busy: boolean; connected: boolean; compose: boolean; filtered: boolean; total: number; sources: Source[];
  first: boolean; setFirst: (open: boolean) => void; submit: (event: FormEvent<HTMLFormElement>) => void;
  retry: () => void; clear: () => void; navigate: (page: Page) => void; error: string;
};

export function EmptyInventory({ busy, connected, compose, filtered, total, sources, first, setFirst, submit, retry, clear, navigate, error }: Props) {
  const preview = !desktop && !demo;
  if (busy && !first) return <PageState icon="refresh" busy title="Checking containers…"/>;
  if (preview) return <PageState icon="cube" title="Explore StackLab" actions={<a className="btn primary" href="?demo=1">Open demo</a>}>
    Open the demo to try StackLab with sample data. Local runtimes are available in the desktop app.</PageState>;
  if (!connected) return <PageState icon="server" title="No runtime connected" actions={<>
      {desktop && !dockerDesktop && engine === "local" && <button className="btn primary" onClick={() => selectEngine("native")}>
        Use StackLab Engine</button>}
      <button className="btn primary" onClick={() => navigate("Engine Center")}>Open Engine Center</button>
      <button className="btn" onClick={retry}>Refresh</button></>}>
    {error || "Check your runtime in Engine Center, then refresh the container list."}</PageState>;
  if (filtered) return <PageState icon="search" title="No results for this filter" actions={<button className="btn" onClick={clear}>Clear filter</button>}>
    {compose && !total ? "Start a Compose project on a connected runtime, then refresh this list." : "Clear the filter to see all " + total + " containers."}</PageState>;

  const source = sources[0];
  const images = source?.images ?? [];
  const hint = <div className="empty-hint"><Icon name="api" size={18}/><div><strong>Test an endpoint without a container</strong>
    <small>The API client can call any address you enter.</small></div>
    <button className="btn" disabled title="API client is locked" onClick={() => navigate("API client")}>
      <Icon name="lock" size={14}/>API client locked</button></div>;
  if (first && source) return <><div className="first-container">
    {images.length ? <form onSubmit={submit}>
      <h2>Create from a local image</h2><p>Choose an image already available on this engine.</p>
      <input type="hidden" name="runtime" value={source.engine}/>
      <label className="field">Local image<Select name="image" required className="mono"><option value="">Select a local tag</option>
        {images.map(image => <option key={image}>{image}</option>)}</Select></label>
      <label className="field">Container name<input className="mono" name="name" required autoFocus pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{1,127}" placeholder="fixture-check"/></label>
      <button type="button" className="link" onClick={() => navigate("Images")}>I have no local images</button>
      {error && <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/>{error}</div>}
      <div><button className="btn primary" disabled={busy}>{busy ? "Creating…" : "Create first container"}</button>
        <button type="button" className="btn" disabled={busy} onClick={() => setFirst(false)}>Cancel</button></div>
    </form> : <div>
      <h2>A local image is required</h2>
      <p>{source.images_unavailable ? "The image list could not be read. Refresh, then try again." : "Pull or build an image in Docker, then refresh Images."}</p>
      <label className="field">Local image<Select name="image" disabled><option>No local images</option></Select></label>
      <div><button className="btn primary" onClick={() => navigate("Images")}>View images</button>
        <button className="btn" onClick={() => setFirst(false)}>Cancel</button></div></div>}
  </div>{hint}</>;
  return <>
    <PageState icon="cube" title="No containers yet" actions={<>
        <button className="btn primary" onClick={() => setFirst(true)}>Create container</button>
        <button className="btn" onClick={retry}>Refresh</button></>}>
      Create a container from a local image or start one outside StackLab and refresh.</PageState>
    {hint}
  </>;
}

import { useState } from "react";
import type { Runtime } from "../domain/runtimes";
import type { Page } from "../domain/resources";

export function EmptyRuntime({ sources, navigate }: {
  sources: Runtime[]; navigate: (page: Page) => void;
}) {
  const [query, change] = useState("");
  const name = query.trim();
  return <section className="mx-auto max-w-3xl p-6 text-sm">
    <h2>No containers on connected runtimes</h2>
    <p className="mx-0 text-soft">Pulling an image downloads it. A container appears here after the engine creates it, even if it later stops.</p>
    <div className="my-4 flex gap-2">
      <button onClick={() => navigate("Images")}>View images</button>
      <button onClick={() => navigate("Networks")}>View networks</button>
      <button onClick={() => navigate("Engine Center")}>Engine Center</button>
    </div>
    <div className="overview-card">
      <h2>Check a Compose network</h2>
      <p>If your Compose file uses an external network, check its exact name on the runtime you use.</p>
      <label className="my-3 flex items-center gap-3">Network name
        <input value={query} placeholder="e.g. dev-net" autoComplete="off" maxLength={255}
          onChange={e => change(e.target.value)} />
      </label>
      {sources.map(source => {
        const networks = source.network_names;
        const found = networks?.includes(name);
        return <div key={source.engine} className="border-t border-line py-3">
          <strong>{source.label}</strong>
          <p className="break-all">{source.images_unavailable ? "Image list unavailable" :
            source.images.length ? "Image tags · " + source.images.slice(0, 5).join(", ") +
              (source.images.length > 5 ? " …" : "") : "No tagged images"}</p>
          <div role="status" className="mt-1 break-all">
            {networks == null ? "Network list unavailable" : !name ? networks.length + " networks" :
              found ? <b className="text-mint">{name} found</b> :
                <b className="text-danger">{name} not found on {source.label}</b>}
          </div>
        </div>;
      })}
      <p>Check <code>docker context show</code> and run <code>docker compose ps -a</code> in your project directory. If the network is missing, check your project’s setup instructions before retrying Compose.</p>
    </div>
  </section>;
}

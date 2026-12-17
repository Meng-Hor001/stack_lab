import { demo } from "../inventory";

export function SshProfile({ workspace, back }: { workspace: string; back: () => void }) {
  return <main className="min-w-0 overflow-auto px-6 py-4 text-[13px]">
    <h1 className="text-[23px] leading-[30px]">Connect over SSH</h1>
    <code className="mt-2 mb-4 block text-xs">Server profile　·　{workspace} workspace</code>
    <div className="grid items-start gap-4 min-[1100px]:grid-cols-[1.9fr_1fr]">
      <section className="overview-card min-h-[620px]">
        <h2>SSH connection profile</h2>
        <p>Preview only · Remote engine connections are not available in this build.</p>
        <div className="my-6 grid grid-cols-[3fr_1fr] gap-5 text-soft [&_input]:mt-2 [&_input]:block [&_input]:h-9 [&_input]:w-full [&_input]:font-mono [&_input]:text-ink">
          <label>Host<input placeholder="server.example" defaultValue={demo ? "qa-01.stacklab.test" : ""} /></label>
          <label>Port<input type="number" min={1} max={65535} defaultValue={22} /></label>
          <label className="col-span-2">Username<input autoComplete="off" defaultValue={demo ? "devops" : ""} /></label>
          <label className="col-span-2">Authentication<input readOnly value="SSH agent" /></label>
          <label className="col-span-2">Profile name<input defaultValue={demo ? "QA server" : ""} /></label>
        </div>
        <h2 className="mt-10 border-t border-line pt-6">Docker access</h2>
        <p>This preview does not save profiles or contact remote servers.</p>
        <div className="mt-28 flex gap-3">
          <button className="primary w-36" disabled>Connect SSH</button>
          <button onClick={back}>Back to overview</button>
        </div>
      </section>
      <aside className="overview-card">
        <h2>Connection checks</h2>
        <p>SSH and Docker are checked separately</p>
        <ol className="list-decimal space-y-5 p-5 marker:text-mint">
          <li>Verify server identity<p>Check the host key fingerprint against a trusted source.</p></li>
          <li>Authenticate<p>Use a key from your SSH agent.</p></li>
          <li>Check Docker access<p>Keep the host session available if the engine is unavailable.</p></li>
        </ol>
      </aside>
    </div>
  </main>;
}

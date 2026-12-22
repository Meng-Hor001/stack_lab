import assert from "node:assert/strict";
import test from "node:test";
import { blankHost, readHosts, remoteAddress, remoteTarget, sshCommand } from "../src/domain/remote.ts";
import { checkConflicts } from "../src/domain/containers.ts";
import { collect } from "../src/domain/runtimes.ts";
import { publishedServices } from "../src/domain/serviceLink.ts";
import { engines } from "../src/state/engine.ts";
import { remoteSession } from "../src/state/remote.ts";

const build = { ...blankHost, host: "build.example", user: "deploy", port: "2222" };
const storage = () => {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
};

test("remote targets accept hosts and reject options, shells and unsafe sockets", () => {
  assert.deepEqual(remoteTarget(build), { socket: "/var/run/docker.sock",
    ssh: { host: "build.example", user: "deploy", port: 2222, folder: "" } });
  for (const host of ["", "-oProxyCommand=id", "a;id", "user@host", "$(id)"])
    assert.throws(() => remoteTarget({ ...build, host }));
  for (const user of ["-l", "a b", "a;b"]) assert.throws(() => remoteTarget({ ...build, user }));
  for (const port of ["0", "65536", "1.5", "x"]) assert.throws(() => remoteTarget({ ...build, port }));
  for (const socket of ["", "docker.sock", "/a/../b", "/a:b", "/%h", "/a/", "/" + "a".repeat(100)])
    assert.throws(() => remoteTarget({ ...build, socket }), socket);
  assert.equal(remoteAddress({ host: "::1", user: "", port: "22" }), "[::1]:22");
  assert.equal(sshCommand({ ...build, key: "id_work", fingerprint: "SHA256:x" }), "ssh -i ~/.ssh/id_work -p 2222 deploy@build.example");
});

test("saved hosts drop malformed entries", () => {
  assert.deepEqual(readHosts(JSON.stringify([build, { host: "x" }, null, { ...build, host: "-v" }])), [build]);
  for (const saved of [null, "{}", "nope"]) assert.deepEqual(readHosts(saved), []);
});

test("remote sessions reopen the last host once and respect a disconnect", async () => {
  const calls = [];
  let connected = false;
  const win = { localStorage: storage(), sessionStorage: storage() };
  const session = remoteSession(win, async action => {
    calls.push(action.kind);
    if (action.kind !== "status") connected = action.kind === "connect";
    return connected ? { host: "build", socket: "/a", version: "1", connected } : null;
  });
  await session.resume();
  assert.deepEqual(calls, []);
  assert.equal(session.available(), false);

  await session.connect(build);
  await session.connect({ ...build, host: "other" });
  await session.connect(build);
  assert.deepEqual(session.hosts().map(h => h.host), ["build.example", "other"]);

  connected = false;
  calls.length = 0;
  await Promise.all([session.resume(), session.resume()]);
  assert.deepEqual(calls, ["status", "connect"]);

  await session.disconnect();
  calls.length = 0;
  await session.resume();
  assert.deepEqual(calls, []);
  assert.equal(session.available(), false);
  session.forget(build);
  assert.deepEqual(session.hosts().map(h => h.host), ["other"]);
});

test("a failed connection is not saved", async () => {
  const win = { localStorage: storage(), sessionStorage: storage() };
  const session = remoteSession(win, async () => { throw Error("This host key is not trusted yet."); });
  await assert.rejects(session.connect(build), /not trusted/);
  assert.deepEqual(session.hosts(), []);
});

test("remote ports are separate from this computer and never become local services", async () => {
  const row = { id: "a", name: "api", image: "api", state: "running", created: "", health: "", networks: [], mounts: [],
    ports: [{ ip: "127.0.0.1", host: "8080", target: "80/tcp" }] };
  const fleet = await collect(["local", "remote"], engines, [], async engine => ({ server: engine, images: [], rows: [row],
    connection: { socket: "/" + engine, version: "1", ...(engine === "remote" ? { host: "deploy@build" } : {}) } }));
  const [local, remote] = fleet.sources;
  assert.equal(remote.label, "Remote Docker · deploy@build");
  assert.match(checkConflicts([fleet.rows[0]], "web", "8080", local), /8080/);
  assert.equal(checkConflicts([fleet.rows[0]], "web", "8080", remote), "");
  assert.match(checkConflicts([fleet.rows[1]], "web", "8080", remote), /8080/);
  assert.equal(checkConflicts([fleet.rows[1]], "web", "8080", local), "");
  assert.deepEqual(publishedServices(fleet.rows).map(service => service.target.engine), ["local"]);
});

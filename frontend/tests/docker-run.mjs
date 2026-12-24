import test from "node:test";
import assert from "node:assert/strict";
import { composeFile, maskRun, readRun } from "../src/domain/dockerRun.ts";

const command = String.raw`docker run -d \
  --name orders-search \
  -p 7700:7700 \
  -v search-data:/meili_data \
  -e MEILI_MASTER_KEY=fixture=value \
  --restart unless-stopped \
  getmeili/meilisearch:v1.11`;

test("a docker run command becomes one reviewed draft", () => {
  const { draft, secrets, notes } = readRun(command);
  assert.equal(draft.name, "orders-search");
  assert.equal(draft.image, "getmeili/meilisearch:v1.11");
  assert.deepEqual(draft.ports, [{ host: 7700, target: 7700, protocol: "tcp" }]);
  assert.deepEqual(draft.volumes, [{ name: "search-data", destination: "/meili_data", readonly: false }]);
  assert.deepEqual(draft.environment, ["MEILI_MASTER_KEY=fixture=value"]);
  assert.equal(draft.limits.restart, "unless-stopped");
  assert.equal(secrets, 1);
  assert.match(notes.join(), /127\.0\.0\.1/);
});

test("grouped flags, quotes, limits, folders and arguments are read like a shell does", () => {
  const { draft, notes } = readRun(`docker run -itd --rm -p127.0.0.1:53:53/udp --memory=1g --cpus 1.5 -v "/srv/my data:/data:ro" -e 'MODE=a b' redis redis-server --save ""`);
  assert.equal(draft.name, "redis");
  assert.equal(draft.image, "redis:latest");
  assert.deepEqual(draft.ports, [{ host: 53, target: 53, protocol: "udp" }]);
  assert.deepEqual(draft.binds, [{ name: "/srv/my data", destination: "/data", readonly: true }]);
  assert.deepEqual([draft.limits.memory, draft.limits.cpu], [1024, 1500]);
  assert.deepEqual(draft.command, ["redis-server", "--save", ""]);
  assert.deepEqual(draft.environment, ["MODE=a b"]);
  assert.match(notes.join(), /--rm/);
  assert.doesNotMatch(notes.join(), /network/);
});

test("anything that would change the result is refused with a reason", () => {
  for (const [source, reason] of [
    ["docker run --privileged nginx", /--privileged/], ["docker run --network host nginx", /--network/],
    ["docker run -u 0 nginx", /-u/], ["docker run -e TOKEN nginx", /value for TOKEN/], ["docker run -e A=$HOME nginx", /\$NAME/],
    ["docker run nginx; rm -rf /", /shell syntax/], ["docker run -p 80 nginx", /host port/], ["docker run -v ./a:/a nginx", /full folder path/],
    ["docker run --name x", /image/], ["docker ps", /docker run/], ["docker run 'nginx", /quote/], ["", /docker run/],
    ["docker run -p 80:80 -p 80:81 nginx", /twice/], ["docker run -p 8000-8010:80 nginx", /one host port/],
  ]) assert.throws(() => readRun(source), reason, source);
});

test("secret values are covered in place and left out of the Compose file", () => {
  const masked = maskRun(command);
  assert.equal(masked.text.length, command.length);
  assert.doesNotMatch(masked.text, /fixture|=value/);
  assert.equal(command.slice(masked.image.start, masked.image.end), "getmeili/meilisearch:v1.11");
  for (const source of ["docker run --env=API_KEY=fixture nginx", "docker run -eDB_PASSWORD='fixture x' nginx", "docker run -e TOKEN=fixture"])
    assert.doesNotMatch(maskRun(source).text, /fixture/, source);
  const file = composeFile(readRun(command));
  assert.doesNotMatch(file, /fixture/);
  assert.match(file, /MEILI_MASTER_KEY=\$\{MEILI_MASTER_KEY:\?Set this value\}/);
  assert.match(file, /"127\.0\.0\.1:7700:7700\/tcp"/);
  assert.match(composeFile(readRun("docker run -e 'PRICE=$5' nginx")), /PRICE=\$\$5/);
});

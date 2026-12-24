import test from "node:test";
import assert from "node:assert/strict";
import { composeFile, downloadName, localImage, maskRun, nameFor, readRun } from "../src/domain/dockerRun.ts";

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

test("commands from Command Prompt and PowerShell keep their Windows folders", () => {
  for (const end of ["^", "`"]) for (const line of ["\n", "\r\n"]) {
    const source = ["docker run -d ", "  --name web ", "  -v C:\\Users\\me\\site:/data:ro ", "  -p 8080:80 nginx"].join(end + line);
    const { draft } = readRun(source);
    assert.equal(draft.name, "web");
    assert.deepEqual(draft.binds, [{ name: "C:\\Users\\me\\site", destination: "/data", readonly: true }]);
    assert.equal(maskRun(source).text.length, source.length);
  }
  assert.deepEqual(readRun(String.raw`docker run --volume=D:\data:/data nginx`).draft.binds[0].name, "D:\\data");
  assert.deepEqual(readRun(String.raw`docker run -v D:\\data\\x:/data nginx`).draft.binds[0].name, "D:\\data\\x");
  assert.deepEqual(readRun(String.raw`docker run -v /srv/my\ data:/data nginx`).draft.binds[0].name, "/srv/my data");
  assert.throws(() => readRun("docker run nginx `whoami`"), /shell syntax/);
});

test("a command without --name gets a free name, and --pull is explained", () => {
  assert.equal(readRun("docker run redis", ["redis", "redis-2"]).draft.name, "redis-3");
  assert.equal(readRun("docker run --name redis redis", ["redis"]).draft.name, "redis");
  assert.match(readRun("docker run --pull always redis").notes.join(), /--pull/);
});

test("a container is named after its image", () => {
  assert.equal(nameFor("docker.io/library/postgres:16"), "postgres");
  assert.equal(nameFor("localhost:5000/team/api@sha256:abc", ["api"]), "api-2");
});

test("an image is found and downloaded by its short or full name", () => {
  assert.equal(downloadName("nginx"), "docker.io/library/nginx:latest");
  assert.equal(downloadName("traefik/whoami:v1.11"), "docker.io/traefik/whoami:v1.11");
  for (const name of ["ghcr.io/a/b:1", "localhost:5000/a:1", "docker.io/library/redis:7"]) assert.equal(downloadName(name), name);
  assert.equal(localImage(["nginx:alpine"], downloadName("nginx:alpine")), "nginx:alpine");
  assert.equal(localImage(["docker.io/library/nginx:alpine"], "nginx:alpine"), "docker.io/library/nginx:alpine");
  assert.equal(localImage(["traefik/whoami:v1.11"], downloadName("traefik/whoami:v1.11")), "traefik/whoami:v1.11");
  assert.equal(localImage(["redis:7"], "nginx:alpine"), undefined);
});

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../../", import.meta.url));
const script = join(root, "packaging/install.sh");
const base = "https://github.com/Meng-Hor001/stack_lab/releases/";
const names = { deb: "StackLab_9.8.7_amd64.deb", image: "StackLab_9.8.7_amd64.AppImage", mac: "StackLab-9.8.7-mac-universal.app.tar.gz" };

/** Runs the installer with a fake network, system name and home folder. */
function setup(t, { system = "Linux", machine = "x86_64", corrupt = false, running = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "stacklab install-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "bin"), files = join(dir, "files"), home = join(dir, "home"), temp = join(dir, "tmp");
  for (const path of [bin, files, home, temp]) mkdirSync(path);
  const image = "#!/bin/sh\nmkdir -p squashfs-root/usr/share/icons/hicolor/128x128/apps\necho icon > squashfs-root/usr/share/icons/hicolor/128x128/apps/stacklab.png\n";
  const sums = Object.values(names).map(name => createHash("sha256").update(image).digest("hex") + "  " + name + "\n").join("");
  writeFileSync(join(files, "SHA256SUMS"), sums);
  for (const name of Object.values(names)) writeFileSync(join(files, name), corrupt ? image + "changed" : image);
  const tool = (name, body) => { writeFileSync(join(bin, name), "#!/bin/sh\n" + body); chmodSync(join(bin, name), 0o755); };
  tool("curl", `out=; for a do case $prev in -o) out=$a;; esac; prev=$a; url=$a; done\necho "$url" >> '${dir}/urls'\ncp '${files}'/"\${url##*/}" "$out"\n`);
  tool("uname", `[ "$1" = -m ] && echo ${machine} || echo ${system}\n`);
  tool("pgrep", running ? "exit 0\n" : "exit 1\n");
  tool("fusermount", "exit 0\n");
  const run = (...args) => {
    const out = spawnSync("sh", [script, ...args], { encoding: "utf8", env: { PATH: bin + ":" + process.env.PATH, HOME: home, TMPDIR: temp } });
    assert.deepEqual(readdirSync(temp), [], "temporary files are removed");
    return { ...out, urls: existsSync(join(dir, "urls")) ? readFileSync(join(dir, "urls"), "utf8").trim().split("\n") : [] };
  };
  return { home, run };
}
const skip = process.platform === "win32" && "The shell installer is for Linux and macOS";

test("installer finds the latest release, verifies it and adds a launcher", { skip }, t => {
  const { home, run } = setup(t);
  for (let i = 0; i < 2; i++) { // The second run is an update.
    const out = run("--appimage");
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /Installed StackLab 9\.8\.7 for this user/);
    assert.deepEqual(out.urls.slice(-2), [base + "latest/download/SHA256SUMS", base + "download/v9.8.7/" + names.image]);
  }
  assert.deepEqual(readdirSync(join(home, ".local/bin")), ["StackLab.AppImage"]);
  const entry = readFileSync(join(home, ".local/share/applications/stacklab.desktop"), "utf8");
  assert.ok(entry.includes(`Exec="${home}/.local/bin/StackLab.AppImage"\n`));
  assert.ok(entry.includes(`Icon=${home}/.local/share/icons/stacklab.png\n`));
});

test("installer changes nothing when a download, version or system is wrong", { skip }, t => {
  const cases = [
    [{ corrupt: true }, ["--appimage"], /does not match its published SHA-256/],
    [{ system: "Darwin", corrupt: true }, [], /does not match its published SHA-256/],
    [{ system: "Darwin", running: true }, [], /Quit StackLab first/],
    [{ machine: "aarch64" }, [], /x86-64 only/],
    [{ system: "MINGW64_NT" }, [], /install\.ps1/],
    [{}, ["--version", "1.0/../x"], /Use a version such as/],
    [{}, ["--version", "1.2.3"], /for another version/],
    [{}, ["--wrong"], /Unknown option/],
  ];
  for (const [state, args, message] of cases) {
    const { home, run } = setup(t, state);
    const out = run(...args);
    assert.equal(out.status, 1);
    assert.match(out.stderr, message);
    assert.deepEqual(readdirSync(home), []);
  }
});

test("install commands and file names match the release", () => {
  const read = path => readFileSync(join(root, path), "utf8");
  const publish = read("scripts/publish-release.sh"), readme = read("README.md"), windows = read("packaging/install.ps1");
  for (const name of ["install.sh", "install.ps1"]) {
    assert.ok(publish.includes("packaging/" + name));
    assert.ok(readme.includes(base + "latest/download/" + name));
  }
  assert.match(windows, /^[\x00-\x7f]*$/);
  const signed = read("scripts/sign-updates.py");
  for (const [file, name] of [["packaging/install.sh", "StackLab_${version}_amd64.deb"], ["packaging/install.sh", "StackLab_${version}_amd64.AppImage"],
    ["packaging/install.sh", "stacklab-$version-1-x86_64.pkg.tar.zst"], ["packaging/install.sh", "StackLab-$version-mac-universal.app.tar.gz"]]) {
    assert.ok(read(file).includes(name), name);
    assert.ok(signed.includes(name.replace(/\$\{?version\}?/, "{version}")), name);
  }
  assert.ok(windows.includes("_x64-setup"));
});

test("new copies and copies up to 1.25.0 read different update feeds", () => {
  const read = path => readFileSync(join(root, path), "utf8");
  assert.deepEqual(JSON.parse(read("backend/src-tauri/tauri.conf.json")).plugins.updater.endpoints, [base + "latest/download/updates.json"]);
  assert.match(read("scripts/sign-updates.py"), /BRIDGE = "1\.26\.0"/);
  assert.match(read("scripts/publish-release.sh"), /bridge=v1\.26\.0/);
});

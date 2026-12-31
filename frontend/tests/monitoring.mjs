import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { demoUsage } from "../src/demo/monitoring.ts";
import { alerts, axisMax, bytes, currentUsage, everyMs, keepMs, memoryPercent, readRules, record, runs, usage } from "../src/domain/monitoring.ts";

const source = { engine: "local", server: "srv", label: "Docker" };
const reading = (id, seconds, over = {}) => ({ id, name: id, read: new Date(seconds * 1000).toISOString(), cpu: null, cpu_ns: seconds * 5e8,
  memory: 50, limit: 100, rx: seconds * 100, tx: null, disk_read: 0, disk_write: 0, ...over });
const pass = (...readings) => [{ source, result: { server: "srv", running: readings.length, readings } }];
const play = (steps, series = new Map()) => steps.reduce((map, [seconds, passes]) => record(map, passes, seconds * 1000), series);

test("rates come from engine timestamps and never from a reset or a long pause", () => {
  const first = reading("a", 10);
  assert.equal(usage(null, first, 0).cpu, null);
  const next = usage(first, reading("a", 15), 0);
  assert.equal(next.cpu, 50);
  assert.equal(next.rx, 100);
  assert.equal(next.tx, null, "an unknown counter is not zero");
  assert.equal(next.disk_read, 0);
  assert.equal(usage(first, reading("a", 15, { cpu_ns: 1 }), 0).cpu, null, "restart");
  assert.equal(usage(first, reading("a", 100), 0).cpu, null, "pause");
  assert.equal(usage(first, reading("a", 10), 0).cpu, null, "same reading");
});

test("stopped containers leave a gap and expire", () => {
  let series = play([[0, pass(reading("a", 0), reading("b", 0))], [5, pass(reading("a", 5), reading("b", 5))], [10, pass(reading("a", 10))]]);
  const [a, b] = [...series.values()];
  assert.deepEqual([a.live, b.live], [true, false]);
  assert.equal(b.points.length, 3);
  series = play([[15, pass(reading("b", 15))]], series);
  assert.equal([...series.values()].find(x => x.id === "b").points.at(-1).cpu, null, "no rate across the gap");
  series = record(series, pass(reading("a", 20)), keepMs + 60000);
  assert.deepEqual([...series.values()].map(x => x.id), ["a"]);
});

test("a failed runtime breaks its lines without touching another runtime", () => {
  const other = { ...source, engine: "podman", label: "Podman" };
  const both = (seconds, result) => [...pass(reading("a", seconds)), { source: other, result: !result ? null : { server: "srv", running: 1, readings: [reading("a", seconds)] } }];
  const series = play([[0, both(0, true)], [5, both(5, true)], [10, both(10, false)]]);
  assert.equal(series.size, 2);
  assert.deepEqual([...series.values()].map(x => x.live), [true, false]);
});

test("history stays within one hour", () => {
  const series = play(Array.from({ length: 900 }, (_, i) => [i * everyMs / 1000, pass(reading("a", i * everyMs / 1000))]));
  assert.equal([...series.values()][0].points.length, keepMs / everyMs);
});

test("alerts need three readings in a row", () => {
  const rules = { cpu: 40, memory: null };
  const steps = [0, 5, 10, 15].map(s => [s, pass(reading("a", s))]);
  assert.equal(alerts(play(steps.slice(0, 3)).values(), rules).length, 0);
  const [alert] = alerts(play(steps).values(), rules);
  assert.deepEqual([alert.name, alert.measure, alert.value], ["a", "cpu", 50]);
  assert.equal(alerts(play(steps).values(), { cpu: null, memory: 60 }).length, 0);
  assert.equal(alerts(play(steps).values(), { cpu: 60, memory: 50 })[0].measure, "memory");
  assert.equal(alerts(play([...steps, [20, pass()]]).values(), rules).length, 0, "stopped");
  assert.equal(memoryPercent({ memory: 5, limit: null }), null);
});

test("lines split at gaps", () => {
  const points = [0, 5000, 10000, 60000].map((time, i) => ({ time, cpu: i === 1 ? null : i }));
  assert.deepEqual(runs(points, "cpu").map(run => run.length), [1, 1, 1]);
});

test("demo counters never run backwards", () => {
  const rows = Array.from({ length: 6 }, (_, i) => ({ id: "c" + i, name: "c" + i, state: "running" }));
  const start = Date.now() - 3600000;
  let series = new Map();
  for (let i = 0; i < 700; i++) series = record(series, [{ source, result: demoUsage(rows, start + i * everyMs) }], start + i * everyMs);
  for (const { points } of series.values()) assert.ok(points.slice(1).every(point => point.cpu !== null && point.rx !== null && point.disk_write !== null));
});

test("units and axes are readable", () => {
  assert.deepEqual([bytes(null), bytes(0), bytes(1536), bytes(200 * 2 ** 20), bytes(2 ** 30)],
    [["–", ""], ["0", "B"], ["1.5", "KiB"], ["200", "MiB"], ["1.0", "GiB"]]);
  assert.deepEqual([axisMax(0, false), axisMax(45, false), axisMax(230, false), axisMax(3000, true)], [2, 60, 300, 4096]);
});

test("saved rules reject anything unusable", () => {
  const off = { cpu: null, memory: null, background: false };
  for (const bad of [null, "", "null", "[]", "{", '{"cpu":"90","memory":0,"background":1}', '{"cpu":-1,"memory":101}']) assert.deepEqual(readRules(bad), off);
  assert.deepEqual(readRules('{"cpu":250,"memory":80,"background":true}'), { cpu: 250, memory: 80, background: true });
});

test("the container list shows only fresh readings of running containers", () => {
  const series = play([[0, pass(reading("a", 0))], [5, pass(reading("a", 5))]]);
  const row = { id: "a", state: "running", runtime: { engine: "local", server: "srv" } };
  assert.equal(currentUsage(series, row, 5000).cpu, 50);
  assert.equal(currentUsage(series, { ...row, state: "exited" }, 5000), undefined);
  assert.equal(currentUsage(series, { ...row, runtime: { engine: "remote", server: "srv" } }, 5000), undefined);
  assert.equal(currentUsage(series, row, 60000), undefined, "an old reading is not current");
});

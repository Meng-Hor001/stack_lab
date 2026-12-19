import assert from "node:assert/strict";
import test from "node:test";
import { simulate } from "../src/demo/metrics.ts";
import { append, rate } from "../src/domain/history.ts";
test("bounded five minute window, including gaps", () => {
  let history = [];
  for (let n = 0; n < 300; n++)
    history = append(history, simulate(n * 2000), n * 2000);
  assert.equal(history.length, 150);
  assert.equal(history[0].time, 300000);
  assert.equal(append(history, null, 900000).length, 1);
});
test("rates require uninterrupted samples and a stable container generation", () => {
  const point = (time, rx, started = "x") => ({
    time,
    sample: { ...simulate(time), rx, started },
  });
  const first = point(10000, 200);
  assert.equal(rate(first, point(12000, 2200), "rx"), 1000);
  for (const next of [
    point(12000, 1),
    point(12000, 225, "y"),
    point(10000, 500),
    point(18000, 500),
    point(12000, null),
    { time: 12000, sample: null },
  ])
    assert.equal(rate(first, next, "rx"), null);
});

import {logBuffer} from "../src/domain/logBuffer.ts";
test("logs keep genuine duplicates and enforce count and UTF-8 byte limits",()=>{
  const append=logBuffer();
  const first=append(Array(5001).fill("repeat"),3);
  assert.equal(first.lines.length,5000);
  assert.equal(first.skipped,4);
  const next=append(Array(1024).fill("😄".repeat(1024)));
  assert.equal(next.lines.length,1023);
  assert.equal(next.skipped,5005);
});

test("restart clears chart history even after a gap",()=>{
  const old=append([], {...simulate(1000),started:"first"},1000);
  const next=append(append(old,null,2000),{...simulate(3000),started:"new"},3000);
  assert.equal(next.length,1);
  assert.equal(next[0].sample.started,"new");
});

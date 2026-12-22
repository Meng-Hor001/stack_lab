import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { connectShell, freeNumber, tabShortcut } from "../src/ipc/terminal.ts";

const target = {server:"daemon",started:"start",shell:"sh",cols:80,rows:24};
function setup() {
  let accept, receive, parsed;
  const calls = [], events = [];
  const client = {
    terminalOpen(id, spec, output) {
      assert.equal(id, "a".repeat(64));
      assert.deepEqual(spec,target);
      receive = output;
      return new Promise(resolve => {accept=resolve;});
    },
    async terminalControl(key, action) {
      assert.equal(key, "session");
      calls.push(action);
    },
  };
  const tab = connectShell(client,"a".repeat(64),target,{
    ready: () => events.push("ready"),
    write: (bytes,done) => { events.push(Array.from(bytes)); parsed=done; },
    ended: reason => events.push(reason),
  });
  return {tab, calls, events, receive, parse:()=>parsed(), connect:()=>accept("session")};
}

test("terminal closes a slow connection without replaying input", async () => {
  const t=setup();
  t.tab.close();
  t.tab.type("ignore");
  t.connect();
  t.receive([65]);
  await tick();
  assert.deepEqual(t.events,[]);
  assert.deepEqual(t.calls,[{kind:"close"}]);
});

test("terminal preserves early prompt bytes and waits for rendering before acknowledging", async () => {
  const t=setup();
  t.receive([0,27,255]);
  t.connect();
  await tick();
  assert.deepEqual(t.events,[[0,27,255],"ready"]);
  assert.deepEqual(t.calls,[]);
  t.parse();
  t.tab.resize(100,27);
  await tick();
  assert.deepEqual(t.calls,[{kind:"ack"},{kind:"resize",cols:100,rows:27}]);
  t.receive(null);
  t.tab.type("ignore");
  await tick();
  assert.equal(t.events.at(-1),"Session ended");
  assert.equal(t.calls.length,2);
});

test("terminal preserves input order and splits large Unicode pastes safely", async () => {
  const t=setup();
  t.connect();
  await tick();
  const data="a".repeat(2047)+"😀test";
  t.tab.type(data);
  t.tab.type("\r");
  await tick();
  assert.equal(t.calls.length,3);
  assert.equal(t.calls[1].data,"😀test");
  assert.equal(t.calls.map(c=>c.data).join(""),data+"\r");
});

test("terminal tabs reuse the lowest free number", () => {
  assert.equal(freeNumber([]),1);
  assert.equal(freeNumber([1,2,3]),4);
  assert.equal(freeNumber([1,3]),2);
  assert.equal(freeNumber([2,3]),1);
});

test("terminal tab shortcuts leave ordinary shell keys alone", () => {
  const key = (code, mods = {}) => tabShortcut({ctrlKey:false,metaKey:false,shiftKey:false,altKey:false,code,...mods});
  assert.equal(key("KeyT",{ctrlKey:true,shiftKey:true}),"new");
  assert.equal(key("KeyT",{metaKey:true,shiftKey:true}),"new");
  assert.equal(key("KeyW",{ctrlKey:true,shiftKey:true}),"close");
  assert.equal(key("PageDown",{ctrlKey:true}),"next");
  assert.equal(key("PageUp",{ctrlKey:true}),"previous");
  assert.equal(key("KeyW",{ctrlKey:true}),null, "Ctrl+W deletes a word in the shell");
  assert.equal(key("KeyT",{ctrlKey:true}),null, "Ctrl+T transposes characters in the shell");
  assert.equal(key("KeyC",{ctrlKey:true,shiftKey:true}),null);
  assert.equal(key("KeyT",{ctrlKey:true,shiftKey:true,altKey:true}),null);
  assert.equal(key("PageDown"),null);
});

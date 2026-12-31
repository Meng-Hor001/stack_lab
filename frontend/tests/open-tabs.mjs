import test from "node:test";
import assert from "node:assert/strict";
import { addSent, readSent, readTabs, sentKey, sentRequest, withoutSecrets, writeTabs } from "../src/domain/openTabs.ts";

const template = {method:"POST",url:"http://localhost:8080/orders?page=1",params:[["q","a"]],headers:[["Accept","application/json"]],format:"json",body:'{\n  "id": 1\n}'};
const tab = {template,origin:"http://localhost:8080",values:{id:"1"},dirty:true};

test("open tabs come back as they were", () => {
  const [a,b] = readTabs(writeTabs([{...tab,active:true,name:"Orders",credential:"abc"},{...tab,savedId:"s1",group:"g1",dirty:false}]));
  assert.deepEqual(JSON.parse(JSON.stringify(a.template)),template);
  assert.deepEqual([a.active,a.dirty,a.name,a.credential,a.origin,a.values],[true,true,"Orders","abc","http://localhost:8080",{id:"1"}]);
  assert.deepEqual([b.savedId,b.group,b.dirty],["s1","g1",false]);
  const empty = {method:"GET",url:"",params:[],headers:[],format:"none",body:""};
  assert.deepEqual(readTabs(writeTabs([{template:empty,origin:"",values:{}}])),[]);
});

test("credentials never reach the disk, even in an unfinished body", () => {
  const auth = {kind:"bearer",name:"",secret:"fixture",origin:"http://localhost:8080"};
  const secrets = {...template,url:"http://user:fixture@localhost:8080/a?token=fixture&page=2",params:[["api_key","fixture"]],
    headers:[["Authorization","Bearer fixture"],["Cookie","a=fixture"],["x_api_key","fixture"],["Accept","*/*"]]};
  for (const body of ['{"user":"a","password":"fixture"}','{"a":{"access_token": "fixture","n":1}}','{"password":"fix\\"fixture','{"secret": fixture','user=a&password=fixture','{"password":{"value":"fixture"}}','{"token":["fixture"]}']) {
    const data = writeTabs([{...tab,template:{...secrets,body},auth,reply:{body:"fixture"},sent:"fixture"}]);
    assert.doesNotMatch(data,/fixture/,body);
    assert.equal(readTabs(data).length,1,body);
  }
  const form = {...template,format:"form",body:"",form:[["password","fixture"],["user","a"]]};
  assert.deepEqual(withoutSecrets(form).form,[["password",""],["user","a"]]);
  const safe = withoutSecrets(secrets);
  assert.equal(safe.url,"http://localhost:8080/a?token=&page=2");
  assert.deepEqual(safe.disabledHeaders,[0,1,2]);
});

test("variables and ordinary fields are kept", () => {
  const kept = {...template,url:"{{base_url}}/a?token={{token}}",headers:[["Authorization","Bearer {{token}}"]],body:'{"password":"{{pw}}","tokens":3,"note":"secret"}'};
  const [back] = readTabs(writeTabs([{...tab,template:kept}]));
  assert.deepEqual(JSON.parse(JSON.stringify(back.template)),kept);
});

test("damaged storage never blocks TestLab", () => {
  for (const data of [null,"","{","[]",'{"tabs":3}','{"tabs":[null,{},{"template":{"method":"FETCH"}}]}']) assert.deepEqual(readTabs(data),[]);
  const good = JSON.parse(writeTabs([tab]));
  good.tabs.unshift({template:{...template,headers:"x"}},{template:{...template,disabledHeaders:[9]}});
  assert.equal(readTabs(JSON.stringify(good)).length,1);
  const big = readTabs(writeTabs(Array.from({length:3},() => ({...tab,template:{...template,format:"raw",body:"x".repeat(900_000)}}))));
  assert.deepEqual(big.map(t => t.template.body),["","",""]);
});

test("history reopens a sent request without its secrets", () => {
  const key = sentKey({start:5,method:"POST",origin:"http://localhost:8080"});
  const plain = sentRequest(key,"/orders",tab);
  assert.deepEqual([plain.secrets,plain.shortened],[false,false]);
  assert.deepEqual(JSON.parse(JSON.stringify(readSent(JSON.stringify([plain]))[0].template)),template);
  const auth = {kind:"bearer",name:"",secret:"fixture",origin:"http://localhost:8080"};
  const login = sentRequest(key,"/login",{...tab,auth,credential:"id-1",reply:{body:"fixture"},template:{...template,body:'{"password":"fixture"}'}});
  assert.doesNotMatch(JSON.stringify(login),/fixture/);
  assert.deepEqual([login.secrets,login.credential],[true,"id-1"]);
  const long = sentRequest(key,"/a",{...tab,template:{...template,format:"raw",body:"x".repeat(100_001)}});
  assert.deepEqual([long.shortened,long.template.body],[true,""]);
  for (const data of [null,"{","{}",'[null,{"key":1}]']) assert.deepEqual(readSent(data),[]);
});

test("sent requests are bounded and newest first", () => {
  let rows = [];
  for (let n = 0; n < 120; n++) rows = addSent(rows,sentRequest("k" + n,"/",tab));
  assert.deepEqual([rows.length,rows[0].key,rows[99].key],[100,"k119","k20"]);
  assert.equal(addSent(rows,rows[5]).length,100);
  const wide = {...tab,template:{...template,format:"raw",body:"x".repeat(90_000)}};
  for (let n = 0; n < 20; n++) rows = addSent(rows,sentRequest("w" + n,"/",wide));
  assert.ok(JSON.stringify(rows).length < 1_000_200 && rows[0].key === "w19");
});

test("a tab knows when something was left out on disk", () => {
  const back = tab => readTabs(writeTabs([tab]))[0].cut;
  assert.equal(back(tab),false);
  assert.equal(back({...tab,cut:true}),true);
  assert.equal(back({...tab,template:{...template,headers:[["Authorization","Bearer synthetic"]]}}),true);
  assert.equal(back({...tab,template:{...template,body:"x".repeat(1_600_000)}}),true);
  // Files from older versions do not say, so nothing is assumed.
  assert.equal(readTabs(JSON.stringify({tabs:[tab]}))[0].cut,true);
});

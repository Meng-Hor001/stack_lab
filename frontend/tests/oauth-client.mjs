import test from "node:test";
import assert from "node:assert/strict";
import {bearer,tokenRequest} from "../src/domain/oauthClient.ts";
test("OAuth client credentials use form-encoded Basic and require a secure endpoint",()=>{
  const draft=tokenRequest("https://auth.example/token","a:b","a+b","orders read");
  assert.equal(draft.auth.name,"a%3Ab");
  assert.equal(draft.auth.secret,"a%2Bb");
  assert.equal(draft.body,"grant_type=client_credentials&scope=orders+read");
  assert.throws(()=>tokenRequest("http://example.org/token","x","y",""));
  const reply={status:200,body:JSON.stringify({token_type:"Bearer",access_token:"synthetic",expires_in:60})};
  assert.equal(bearer(reply,10).until,60010);
  assert.throws(()=>bearer({...reply,status:400},10));
  assert.throws(()=>bearer({...reply,truncated:true},10));
});

import {beginCode,exchange,session} from "../src/domain/oauthClient.ts";
import {createHash} from "node:crypto";

test("PKCE binds the callback, state, and verifier to a short-lived flow",async()=>{
  const redirect="http://127.0.0.1:8765/return";
  const flow=await beginCode("https://issuer.test/login","https://issuer.test/token","client",redirect,"read");
  const params=new URL(flow.url).searchParams;
  assert.equal(params.get("code_challenge_method"),"S256");
  assert.equal(params.get("code_challenge"),createHash("sha256").update(flow.verifier).digest("base64url"));
  assert.ok(!flow.url.includes(flow.verifier));
  const callback=redirect+"?state="+flow.state+"&code=test";
  const request=exchange(flow,callback);
  assert.equal(new URLSearchParams(request.body).get("code_verifier"),flow.verifier);
  for(const bad of [callback+"&code=two",callback+"&error=denied",callback.replace("8765","8766"),callback.replace(flow.state,"bad")])
    assert.throws(()=>exchange(flow,bad));
  assert.throws(()=>exchange({...flow,expires:0},callback));
});

test("refresh rotation keeps the previous grant only when the provider omits a replacement",()=>{
  const reply=refresh_token=>({status:200,body:JSON.stringify({access_token:"example",token_type:"bearer",refresh_token})});
  const issue=(value,previous)=>session(reply(value),0,"https://issuer.test/token","client",previous);
  const first=issue("first");
  assert.equal(issue(undefined,first.renew).renew,first.renew);
  assert.equal(new URLSearchParams(issue("second",first.renew).renew.body).get("refresh_token"),"second");
  assert.throws(()=>issue("",first.renew));
});

import {renewSession} from "../src/domain/oauthClient.ts";
test("renewal skips valid grants and discards cancelled or failed responses",async()=>{
  const reply={status:200,body:JSON.stringify({access_token:"new",token_type:"Bearer",refresh_token:"updated"})};
  const old=session(reply,0,"https://issuer.test/token","client");
  const valid={...old,until:Date.now()+60000};
  assert.equal(await renewSession(valid,"id",assert.fail,()=>true),valid);
  let active=true;
  const cancel=async request=>{
    assert.equal(request.id,"id");
    assert.equal(request.url,"https://issuer.test/token");
    assert.equal(new URLSearchParams(request.body).get("grant_type"),"refresh_token");
    active=false;
    return reply;
  };
  assert.equal(await renewSession(old,"id",cancel,()=>active),undefined);
  await assert.rejects(renewSession(old,"id",async()=>({status:400}),()=>true),/renewal failed/);
  await assert.rejects(renewSession({...old,renew:undefined},"id",assert.fail,()=>true),/expired/);
  const next=await renewSession(old,"id",async()=>reply,()=>true);
  assert.equal(next.secret,"new");
  assert.ok(next.until>Date.now());
});

import {signJwt} from "../src/domain/jwt.ts";
import {createHmac} from "node:crypto";
test("JWTs carry the claims, an expiry and a valid signature",async()=>{
  for(const [name,hash] of [["HS256","sha256"],["HS384","sha384"],["HS512","sha512"]]) {
    const [head,body,signature]=(await signJwt(name,"synthetic",'{"sub":"é"}',60,1000000)).split(".");
    const read=part=>JSON.parse(Buffer.from(part,"base64url"));
    assert.deepEqual(read(head),{alg:name,typ:"JWT"});
    assert.deepEqual(read(body),{iat:1000,exp:4600,sub:"é"});
    assert.equal(signature,createHmac(hash,"synthetic").update(head+"."+body).digest("base64url"));
  }
  assert.equal(JSON.parse(atob((await signJwt("HS256","s",'{"exp":5}')).split(".")[1])).exp,5);
  for(const [secret,payload] of [["","{}"],["s","{"],["s","[]"],["s","null"]]) await assert.rejects(signJwt("HS256",secret,payload));
});

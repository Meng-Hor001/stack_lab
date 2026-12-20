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

import assert from "node:assert/strict";
import test from "node:test";
import { canonicalTag, imageReference, validHost } from "../src/domain/imageReview.ts";

test("registry references preserve private ports and distinguish Docker Hub aliases",()=>{
  assert.equal(imageReference("host:5000","team/tool","v1"),"host:5000/team/tool:v1");
  for(const bad of ["a","user@host.test","host:0","https://a.com","a.b/path"])assert.equal(validHost(bad),false);
  for(const repo of ["a/../b","a:b","team//tool","Team","a?tag=b"])assert.equal(imageReference("ghcr.io",repo,"v1"),"");
  assert.equal(canonicalTag("alpine:3.21"),"docker.io/library/alpine:3.21");
  assert.equal(canonicalTag("team/tool:v1"),"docker.io/team/tool:v1");
  assert.equal(canonicalTag("host:5000/team/tool:v1"),"host:5000/team/tool:v1");
});
test("image update checks split ports and tags without treating digests as tags",async()=>{
  const {splitTag}=await import("../src/domain/imageReview.ts");
  assert.deepEqual(splitTag("alpine:3.21"),{host:"docker.io",repository:"library/alpine",tag:"3.21"});
  assert.deepEqual(splitTag("localhost:5000/team/app:v1"),{host:"localhost:5000",repository:"team/app",tag:"v1"});
  for(const value of ["host:5000/team/app","app@sha256:aaa","<none>:<none>"])assert.equal(splitTag(value),undefined);
});

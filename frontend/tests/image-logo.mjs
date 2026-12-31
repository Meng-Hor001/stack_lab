import test from "node:test";
import assert from "node:assert/strict";
import { imageLogo } from "../src/domain/imageLogo.ts";

test("well-known images show their logo and other images do not", () => {
  for (const [image, logo] of [["postgres:18.4", "postgresql"], ["docker.io/library/postgres:18", "postgresql"], ["bitnami/postgresql", "postgresql"],
    ["localhost:5000/redis", "redis"], ["nginx@sha256:abc", "nginx"], ["mcr.microsoft.com/dotnet/aspnet:9.0", "dotnet"], ["apache/kafka:4.1.0", "apachekafka"],
    ["supabase/studio:1", "supabase"], ["me/studio", undefined], ["my-shop-api:dev", undefined], ["nginx-of-mine", undefined],
    ["sha256:0123", undefined], ["constructor", undefined], ["", undefined]]) assert.equal(imageLogo(image), logo, image);
});

export type Grant = "code" | "client";
export type Token = { reference: string; grant: Grant; until: number; lifetime: string };
export const defaults = {
  issuer: "https://auth.stacklab.test", authorize: "https://auth.stacklab.test/authorize", token: "https://auth.stacklab.test/oauth/token",
  redirect: "http://127.0.0.1:43187/callback", challenge: "S256", desktop: "stacklab-desktop", service: "stacklab-qa-service", scope: "orders.read",
};
/** Returns a token reference only. The demo never creates a real token. */
export function issue(grant: Grant, client: string): Token {
  if (grant === "client" && client !== defaults.service) throw Error("Client authentication failed");
  const minutes = grant === "code" ? 15 : 60;
  return { grant, reference: grant === "code" ? "stacklab-qa-oauth" : "stacklab-qa-service",
    until: Date.now() + minutes * 60000, lifetime: grant === "code" ? "15 minutes" : "1 hour" };
}

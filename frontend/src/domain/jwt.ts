export const jwtAlgorithms = ["HS256", "HS384", "HS512"] as const;
export type JwtAlgorithm = typeof jwtAlgorithms[number];

const encode = (bytes: Uint8Array) => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""))
  .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

/** Signs a payload on this device. Adds the issue time and an expiry when the payload has none. */
export async function signJwt(algorithm: JwtAlgorithm, secret: string, payload: string, minutes = 60, now = Date.now()) {
  if (!secret) throw Error("Enter the secret.");
  let claims: unknown;
  try { claims = JSON.parse(payload.trim() || "{}"); } catch { throw Error("The payload is not valid JSON."); }
  if (!claims || typeof claims !== "object" || Array.isArray(claims)) throw Error("The payload must be a JSON object.");
  const text = new TextEncoder(), issued = Math.floor(now / 1000);
  const part = (value: object) => encode(text.encode(JSON.stringify(value)));
  const head = part({ alg: algorithm, typ: "JWT" }) + "." + part({ iat: issued, exp: issued + minutes * 60, ...claims });
  const key = await crypto.subtle.importKey("raw", text.encode(secret), { name: "HMAC", hash: "SHA-" + algorithm.slice(2) }, false, ["sign"]);
  const token = head + "." + encode(new Uint8Array(await crypto.subtle.sign("HMAC", key, text.encode(head))));
  if (token.length > 8192) throw Error("The payload is too large.");
  return token;
}

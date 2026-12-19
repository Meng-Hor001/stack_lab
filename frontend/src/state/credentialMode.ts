const key = "stacklab.credentials";
/** When on, requests use only credentials typed in this session. */
export function sessionOnly() {
  try { return window.localStorage?.getItem(key) === "session"; } catch { return false; }
}
export function setSessionOnly(on: boolean) {
  try { if (on) window.localStorage.setItem(key, "session"); else window.localStorage.removeItem(key); }
  catch { /* The choice still applies to this screen. */ }
}

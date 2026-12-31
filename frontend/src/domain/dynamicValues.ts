/** Values that are made up again for every request. The names are the ones Postman uses. */
const pick = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];
const first = ["Ana", "Bora", "Chen", "Dara", "Elif", "Farid", "Grace", "Hugo", "Ines", "Jonas", "Kim", "Lina", "Maya", "Noah", "Omar", "Sokha"];
const last = ["Silva", "Kaya", "Wang", "Sok", "Demir", "Haddad", "Miller", "Costa", "Novak", "Berg", "Park", "Rossi", "Patel", "Smith"];
const whole = (from: number, to: number) => String(from + Math.floor(Math.random() * (to - from + 1)));
const makers: Record<string, () => string> = {
  $guid: () => crypto.randomUUID(),
  $timestamp: () => String(Math.floor(Date.now() / 1000)),
  $isoTimestamp: () => new Date().toISOString(),
  $randomUUID: () => crypto.randomUUID(),
  $randomInt: () => whole(0, 1000),
  $randomBoolean: () => pick(["true", "false"]),
  $randomFirstName: () => pick(first),
  $randomLastName: () => pick(last),
  $randomFullName: () => pick(first) + " " + pick(last),
  $randomEmail: () => pick(first).toLowerCase() + whole(100, 99999) + "@example.com",
  $randomWord: () => pick(["amber", "bridge", "cloud", "delta", "ember", "forest", "harbor", "island", "lantern", "meadow"]),
  $randomPrice: () => (Number(whole(100, 99999)) / 100).toFixed(2),
};
export const dynamicNames = Object.keys(makers);
export const isDynamic = (name: string) => name.startsWith("$");
export const dynamicValue = (name: string) => Object.hasOwn(makers, name) ? makers[name]() : undefined;
/** The server name must stay the same between review and send. */
export const dynamicServer = (url: string) => /^\s*(?:[a-z]+:\/\/)?[^/?#]*\{\{\s*\$/i.test(url);

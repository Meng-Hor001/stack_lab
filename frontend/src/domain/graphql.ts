export type GraphqlBody = { query: string; variables: string };

/** Reads a JSON body that only holds a GraphQL request. */
export function readGraphql(body: string): GraphqlBody | undefined {
  try {
    const data = JSON.parse(body);
    if (!data || typeof data !== "object" || typeof data.query !== "string" ||
      Object.keys(data).some(key => key !== "query" && key !== "variables")) return;
    const variables = data.variables ?? {};
    if (typeof variables !== "object" || Array.isArray(variables)) return;
    return { query: data.query, variables: Object.keys(variables).length ? JSON.stringify(variables, null, 2) : "" };
  } catch { return; }
}

/** Throws when the variables are not a JSON object. */
export function writeGraphql({ query, variables }: GraphqlBody) {
  let data: unknown = {};
  if (variables.trim()) try { data = JSON.parse(variables); } catch { data = undefined; }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("Write the variables as a JSON object.");
  return JSON.stringify({ query, variables: data });
}

export const isGraphql = (request: { method: string; format: string; body: string }) =>
  request.method === "POST" && request.format === "json" && readGraphql(request.body) !== undefined;

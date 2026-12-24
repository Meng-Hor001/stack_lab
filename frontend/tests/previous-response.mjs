import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { simulateHttp } from "../src/demo/requests.ts";

test("orders 404 keeps the previous 200 separate and renders returned markup as text", async t => {
  const vite = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)), configFile:false,
    esbuild:{jsx:"automatic"}, server:{middlewareMode:true,ws:false,hmr:false,watch:null},
    optimizeDeps:{noDiscovery:true},
  });
  t.after(() => vite.close());
  const {HttpResponse,PreviousResponse} = await vite.ssrLoadModule("/src/components/HttpResponse.tsx");
  const orders = id => simulateHttp({method:"GET",params:[],url:"http://127.0.0.1:18080/orders/"+id},
    [{id:"8f2c9a14d7b1",state:"running",ports:[{target:"8000/tcp",host:"18080"}]}]);
  // The previous reply opens from the Compare tab.
  const current = renderToStaticMarkup(createElement(HttpResponse,{result:orders(2),prior:orders(1)}));
  assert.match(current, /404/);
  assert.match(current, /Order missing/);
  assert.match(current, />Compare</);
  assert.doesNotMatch(current, /ready/);
  const render = reply => renderToStaticMarkup(createElement(PreviousResponse,{reply}));
  const html = render(orders(1));
  assert.match(html, /Previous, 200 OK/);
  assert.match(html, /ready/);
  assert.doesNotMatch(html, /Order missing/);
  const unsafe = {...orders(1),body:"<script>sample</script>",truncated:true};
  assert.match(render(unsafe), /&lt;script&gt;sample/);
  assert.match(render(unsafe), /Truncated/);
  assert.doesNotMatch(render({...unsafe,binary:true}), /sample/);
});

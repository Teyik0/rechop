import { createRechop } from "@rechop/sdk";
import { renderToString } from "react-dom/server";

import { Shop } from "./react";

const storeId = Bun.env.RECHOP_STORE_ID ?? "";
const apiUrl = Bun.env.RECHOP_API_URL ?? "https://api.rechop.app";
const port = Number(Bun.env.PORT ?? 4180);
const define = {
  RECHOP_STORE_ID: JSON.stringify(storeId),
  RECHOP_API_URL: JSON.stringify(apiUrl),
};

const built = await Bun.build({
  entrypoints: [
    `${import.meta.dir}/shop.ts`,
    `${import.meta.dir}/react-client.tsx`,
  ],
  outdir: `${import.meta.dir}/out`,
  target: "browser",
  define,
});
if (!built.success) {
  throw new AggregateError(built.logs, "The pages do not build");
}

const rechop = createRechop({ storeId, apiUrl });
const locale = "fr";

const reactPage = async (sessionId: string | null) => {
  const [store, legal, products] = await Promise.all([
    rechop.store(),
    rechop.legal({ locale }),
    rechop.products.list({ locale, kind: "SINGLE", take: 6 }),
  ]);
  if (!(store.data && legal.data && products.data)) {
    return new Response(
      JSON.stringify([store.error, legal.error, products.error]),
      { status: 502 },
    );
  }
  const props = {
    store: store.data,
    termsId: legal.data.terms?.id ?? null,
    products: products.data.map(({ id, name }) => ({ id, name })),
    sessionId,
  };
  const html = renderToString(<Shop {...props} rechop={rechop} />);
  return new Response(
    `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Boutique React</title></head><body><div id="root">${html}</div><script id="props" type="application/json">${JSON.stringify(props).replaceAll("<", "\\u003c")}</script><script type="module" src="/react-client.js"></script></body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );
};

Bun.serve({
  port,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.endsWith(".js")) {
      return new Response(Bun.file(`${import.meta.dir}/out${url.pathname}`));
    }
    if (url.pathname.startsWith("/react")) {
      return await reactPage(
        url.pathname.endsWith("/thanks")
          ? url.searchParams.get("session_id")
          : null,
      );
    }
    return new Response(Bun.file(`${import.meta.dir}/shop.html`));
  },
});
console.log(`http://localhost:${port}/ and http://localhost:${port}/react/`);

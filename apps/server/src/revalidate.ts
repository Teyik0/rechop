import { fromProxy } from "@rechop/server/lib/shopper-ip";
import { Elysia, t } from "elysia";

export const REVALIDATE_PATH = "/_internal/revalidate";

export const revalidateRoute = (
  secret: string | undefined,
  revalidate: (tags: string[]) => Promise<boolean>,
) =>
  new Elysia({ normalize: false, name: "revalidate" }).post(
    REVALIDATE_PATH,
    {
      body: t.Object(
        { stale: t.Array(t.String()), gone: t.Array(t.String()) },
        { additionalProperties: true },
      ),
    },
    async ({ body, request, status }) =>
      fromProxy(request, secret)
        ? { purged: await revalidate([...body.stale, ...body.gone]) }
        : status(404),
  );

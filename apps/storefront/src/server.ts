import { furin } from "@teyik0/furin";
import { Elysia } from "elysia";

const app = new Elysia().use(await furin({ style: "nextjs" }));

export const port = Number(Bun.env.PORT ?? 4172);

if (import.meta.main) {
  app.listen(port, () => {
    console.info(`Spice World : http://localhost:${port}`);
  });
}
export default app;

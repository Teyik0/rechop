# Rechop storefront

The shop website of [Spice World](https://spice-world.rechop.app), Rechop's demo store, written to be copied: set the id of your store and it sells your catalog, in French and English, with customer accounts, delivery or pickup, payment on Stripe, and the legal pages and withdrawal form French law requires.

```sh
bunx giget gh:Teyik0/rechop/apps/storefront my-shop
cd my-shop
bun install
bun run dev    # http://localhost:4172, on Spice World
```

Then write your store's id (`list_stores` of Rechop's MCP server) in `.env.local`:

```sh
RECHOP_STORE_ID=<your store id>
```

[`AGENTS.md`](AGENTS.md) is the guide, written for the agent that adapts the site and puts it online with you: what to change, what must keep working, how to open the store and where to host it (Railway with the `Dockerfile`, Vercel, or a server of your own).

It needs [Bun](https://bun.sh) 1.5 and talks to Rechop's public API through [`@rechop/sdk`](https://www.npmjs.com/package/@rechop/sdk), with no key and no secret. Its documentation is at [rechop.app/en/docs](https://rechop.app/en/docs).

## License

MIT, in [`LICENSE`](LICENSE). The font, Hanken Grotesk, is under the SIL Open Font License, in [`public/fonts/OFL.txt`](public/fonts/OFL.txt).

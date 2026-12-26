# Rechop storefront

A shop website for a [Rechop](https://rechop.app) store: catalog, packs, cart, delivery or pickup, payment on Stripe, legal pages and withdrawal. TanStack Start on Cloudflare Workers.

```sh
bunx giget gh:Teyik0/rechop/examples/storefront my-shop
cd my-shop && bun install && bun run dev
```

It opens on Spice World, the demo store. Put your store's id in `.env.local` (`VITE_RECHOP_STORE_ID`) to show yours.

[AGENTS.md](AGENTS.md) says what can change, what must keep working, and every step from a Rechop account to a store that sells.

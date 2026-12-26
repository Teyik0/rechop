### Setup

```bash
bun install
bun dev
bunx sst deploy --stage <stage>
```

Before the first `bun dev`, copy each app's `.env.example` to `.env` and run `bun run db:migrate` from `apps/server` against your own database. `bun dev` starts the apps and the Stripe webhook listener (see `package.json`). Pull request deployments run through `.github/workflows/preview.yaml`, production through `.github/workflows/production.yaml`: see `infra/README.md`.

### License

The source is available, not open source:

- Everything except `examples/storefront` and `packages/sdk` is under the [PolyForm Noncommercial License 1.0.0](LICENSE): read it, run it and change it for any noncommercial purpose.
- `examples/storefront` is under the [MIT License](examples/storefront/LICENSE): copy it to build a shop, commercial or not.
- `packages/sdk` (`@rechop/sdk` on npm) is under the [MIT License](packages/sdk/LICENSE): use it in any site, commercial or not.

Selling with Rechop hosted on [rechop.app](https://rechop.app) needs no license to this code. For any other commercial use, write to contact@rechop.app.

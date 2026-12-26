### Setup

```bash
bun install
bun dev
bunx sst deploy --stage <stage>
```

Before the first `bun dev`, copy each app's `.env.example` to `.env` and run `bun run db:migrate` from `apps/server` against your own database. `bun dev` starts the apps and the Stripe webhook listener (see `package.json`). Pull request deployments run through `.github/workflows/preview.yaml`, production through `.github/workflows/production.yaml`: see `infra/README.md`.

### License

The source is available, not open source: it is under the [PolyForm Noncommercial License 1.0.0](LICENSE). Read it, run it and change it for any noncommercial purpose. A folder with its own `LICENSE` follows that one instead.

Selling with Rechop hosted on [rechop.app](https://rechop.app) needs no license to this code. For any other commercial use, write to contact@rechop.app.

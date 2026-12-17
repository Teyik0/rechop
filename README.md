### Setup

```bash
bun install
bun dev
bunx sst deploy --stage <stage>
```

Before the first `bun dev`, copy each app's `.env.example` to `.env` and run `bun run db:migrate` from `apps/server` against your own database. `bun dev` starts the apps and the Stripe webhook listener (see `package.json`). Pull request deployments run through `.github/workflows/preview.yaml`, production through `.github/workflows/production.yaml`: see `infra/README.md`.

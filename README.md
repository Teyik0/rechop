### Setup

```bash
bun install
bun dev
bunx sst deploy --stage <stage>
```

`bun dev` starts the apps and the Stripe webhook listener (see `package.json`). Pull request deployments run through `.github/workflows/preview.yaml`.

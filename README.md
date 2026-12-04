### Environnement

```bash
bun install
bun dev
bunx sst deploy --stage <stage>
```

`bun dev` lance les apps et l'écoute des webhooks Stripe (`package.json`). Les déploiements de PR passent par `.github/workflows/preview.yaml`.

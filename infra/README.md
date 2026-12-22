# Server

One Debian server runs production and the pull request previews: one executable per app, compiled by Bun, under systemd and without a container. Cloudflare Tunnel is the only way in, and the processes talk over Unix sockets, so the apps open no port.

```
Cloudflare ── tunnel ── cloudflared ─┬─ app.sock ───── dashboard ─┐
                                     ├─ shop.sock ──── storefront ┼── api-1.sock, api-2.sock ── Neon
                                     ├─ site.sock ──── landing, on the bare domain and without the API
                                     ├─ gateway ────── dashboard-pr-N, spice-world-pr-N, landing-pr-N, api-pr-N
                                     └─ ssh ────────── rechop-deploy, for the CI
```

| File             | Role                                                                                                                    |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `setup.sh`       | Prepares the server. Can be run again, which restarts the tunnel: a few seconds without traffic                         |
| `deploy.ts`      | `rechop-deploy` on the server: starts a release next to the old one, moves the links once it answers, stops the old one |
| `gateway.ts`     | Sends `dashboard-pr-80.<domain>` to the dashboard of `pr-80`, and so on                                                 |
| `pack.sh`        | Puts the four builds and their settings in the archive `rechop-deploy up` reads                                         |
| `systemd/`       | The units: one instance per process                                                                                     |
| `server.test.ts` | Runs on a real server in CI (job `Deploy to a server`)                                                                  |

The tunnel, its routes, the DNS records and the SSH access policy are in `sst.config.ts`.

## Every day

Nothing to do: a push to `main` runs `production.yaml`, a pull request runs `preview.yaml`. On the server, as root:

```bash
rechop-deploy production status
rechop-deploy production rollback production       # or the "Production" workflow with "rollback": removes the current release, does not migrate the database back
rechop-deploy preview down pr-80
journalctl --unit='rechop-production@*' --follow
```

Production keeps its last three releases, a preview only its own. At most four previews run at once, and all of them together are capped in memory and processor by `systemd/rechop-preview.slice`.

To run more API processes, add a name to `SCOPES.production.apis` in `deploy.ts` and run the setup again: the next deploy starts it.

## First installation

1. One SSH key per scope. Each can only run `rechop-deploy` for its scope.

   ```bash
   ssh-keygen -t ed25519 -N '' -C '' -f infra/deploy-production
   ssh-keygen -t ed25519 -N '' -C '' -f infra/deploy-preview
   ```

2. The tunnel, with the domain already on Cloudflare. Check first that the diff replaces and deletes no Neon resource.

   ```bash
   bunx sst diff --stage production
   bunx sst deploy --stage production       # prints the values used below
   ```

3. The server, and again after any change in this folder:

   ```bash
   COPYFILE_DISABLE=1 tar --create --exclude='deploy-production' --exclude='deploy-preview' infra |
     ssh root@<address> "cd \$(mktemp -d) && tar --extract && TUNNEL_TOKEN='<token>' infra/setup.sh"
   ```

   Leave `TUNNEL_TOKEN` and the keys out later: the server keeps them.

4. GitHub. Repository variables, since the workflows read them outside of any environment: `DOMAIN`, the domain without a subdomain, and `SERVER_HOST_KEY`, given by `ssh root@<address> "cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub"`. `GOOGLE_MAPS_KEY` is one too: browsers see this key, and as a secret the workflows would not find it. Then, for each of the environments `Production` and `Preview`:

   | Name                                                                  | Value                                                                                       |
   | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
   | Secret `SERVER_SSH_KEY`                                               | `infra/deploy-production` or `infra/deploy-preview`; then delete the files from your disk   |
   | Secrets `TUNNEL_SERVICE_TOKEN_ID`, `TUNNEL_SERVICE_TOKEN_SECRET`      | Printed by `sst deploy`                                                                     |
   | `Production` only: secret `EDGE_PURGE_TOKEN`, variable `EDGE_ZONE_ID` | Printed by `sst deploy`; the token can only empty the zone's cache                          |
   | Application secrets                                                   | Those the workflow names under `Pack the release`; `APP_DATABASE_PASSWORD` in production    |
   | Secret `BETTER_AUTH_SECRET`                                           | One value per environment: with production's, a preview could forge its sessions and tokens |
   | Secret `OAUTH_PROXY_SECRET`                                           | `openssl rand -hex 32`, the same in both: previews sign in with Google through production   |

   Restrict `Production` to the branch `main`: its SSH key reaches production. Then delete the repository secrets of the same names: every branch can read those.

5. Before the domain serves merchants:
   - `DATABASE_URL=<production url of the owner role> bun load/serve-domain.ts spice-world spice-world.<domain>` from `apps/server`
   - Google OAuth: the redirect `https://dashboard.<domain>/api/auth/callback/google`
   - Stripe: a Connect webhook endpoint ("connected accounts" events) at `https://dashboard.<domain>/api/stripe/webhook` with the events of `CONNECT_EVENTS` (`apps/server/src/modules/payments/constants.ts`) and `STRIPE_API_VERSION`, then its signing secret as `STRIPE_CONNECT_WEBHOOK_SECRET` in the `Production` environment: the API does not start without it
   - Google Maps browser key: the shop domains
   - Resend: add the domain, copy its DNS records to Cloudflare without the proxy, then `from` in `auth.plugin.tsx` and `orders/service.ts`
   - Passkeys are tied to the domain: accounts that have one must add it again

6. Once the CI has deployed through the tunnel, close port 22 in the provider's firewall. To run the setup again, or when the tunnel is down, open it there for your address alone, then close it; the provider's web console works without it.

## To know

- **Cloudflare keeps the shop's public pages.** The rule `rechop-shop-cache` in `sst.config.ts` covers `spice-world.<domain>` and only keeps what the storefront declares public: carts and accounts are `no-store`. Each write empties the shop's pages through `cacheTagPurger` (`apps/storefront/src/lib/edge.ts`), and each deploy empties everything. The free plan gives back five purges a minute after the first 25: past that, changes leave together and may show up to 12 seconds later, and a purge that keeps failing is logged while pages expire by themselves. Previews are not cached. A merchant's own domain on this zone must be added to the rule.
- **Previews share production's Stripe key and its connected accounts.** Each preview opens its own Connect endpoint (`load/stripe-webhook.ts`) and deletes it when its PR closes; Stripe allows 16 endpoints, so at most about 15 PRs can be open at once. The preview database copies production's `PaymentAccount` rows, so before production takes live payments, previews must get a test-mode key of their own.
- **The tunnel's service token lasts one year.** After that the CI can no longer deploy nor roll back; what runs keeps running. Before its expiry, press "Refresh" on `rechop-ci` in Cloudflare (Zero Trust, Access, Service credentials): the value stays the same.
- **A new `APP_DATABASE_PASSWORD` takes effect before the release that knows it.** The deploy that brings it changes the database role first: until the new release runs, about a minute later, the old one can no longer open a connection, and no release from before can be rolled back to. Change it only if it leaked, then run the "Production" workflow at a quiet time.
- **Previews trust each other.** They share one system user, so the code of one can reach the sockets and settings of another. They cannot reach production's. Only open pull requests to people you trust with the preview secrets.
- **`app.<domain>` and `shop.<domain>` are the former addresses.** Cloudflare redirects them, path and query kept, to `dashboard.<domain>` and `spice-world.<domain>`, and `www.<domain>` to `<domain>` (`rechop-moved-hosts` in `sst.config.ts`). Stripe and the MCP clients need the new address: Stripe follows no redirect, and a token is only valid for the address it was issued for.
- **The landing's film is on R2**, in the bucket `rechop-media` served by `media.<domain>`: Cloudflare's terms want videos on its own storage, not passed through its cache from this server. Browsers keep a file for a year, so a new film gets a new name, then `FILMS` in `apps/landing/src/lib/site.ts` changes:

  ```bash
  bunx wrangler r2 object put rechop-media/film/rechop-fr-<start of its SHA-256>.mp4 --remote --file <file> \
    --content-type video/mp4 --cache-control 'public, max-age=31536000, immutable'
  ```

- **`*.<domain>` belongs to the previews.** The platform store uses `spice-world.<domain>` or its own domain, not another subdomain of this one.

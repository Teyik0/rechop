# Server

One Debian server runs production and the pull request previews: one executable per app, compiled by Bun, under systemd and without a container. Cloudflare Tunnel is the only way in, and the processes talk over Unix sockets, so the apps open no port.

```
Cloudflare ── tunnel ── cloudflared ─┬─ app.sock ───── dashboard ── api-1.sock, api-2.sock ── Neon
                                     ├─ shop.sock ──── storefront, which calls api.<domain> like any merchant's site
                                     ├─ site.sock ──── landing, on the bare domain and without the API
                                     ├─ gateway ─┬──── api.<domain>: the public routes of api-1.sock, api-2.sock
                                     │           ├──── spice-world.<domain>/shop/mcp: the shop MCP of api-1.sock, api-2.sock
                                     │           └──── previews ── dashboard-pr-N, spice-world-pr-N, landing-pr-N, api-pr-N
                                     ├─ rechop-sites/<name>.sock ── the website of a merchant, on its own domain
                                     └─ ssh ────────── rechop-deploy, for the CI
```

| File              | Role                                                                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setup.sh`        | Prepares the server. Can be run again: a second connector carries the traffic while the tunnel restarts                                            |
| `deploy.ts`       | `rechop-deploy` on the server: starts a release next to the old one, moves the links once it answers, stops the old one                            |
| `gateway.ts`      | Sends `api.<domain>` to the production API, its public routes only, `spice-world.<domain>/shop/mcp` to its shop MCP, and the rest to `previews.ts` |
| `previews.ts`     | Sends `dashboard-pr-80.<domain>` to the dashboard of `pr-80`, `spice-world-pr-80.<domain>/shop/mcp` to its API, and so on                          |
| `shop-mcp.ts`     | What both gateways send with `/shop/mcp`: the shop's origin and the stage's proxy secret, none of the caller's credentials                         |
| `gateway.test.ts` | What the gateway lets through, and what it does when an API process does not answer                                                                |
| `pack.sh`         | Puts the four builds and their settings in the archive `rechop-deploy up` reads                                                                    |
| `systemd/`        | The units: one instance per process                                                                                                                |
| `server.test.ts`  | Runs on a real server in CI (job `Deploy to a server`)                                                                                             |
| `backup.ts`       | Copies the production database, encrypted, and restores a copy. Runs from GitHub, never on this server                                             |

The tunnel, its routes, the DNS records, the SSH access policy and the bucket of the backups are in `sst.config.ts`.

## Every day

Nothing to do: a push to `main` runs `production.yaml`, a pull request runs `preview.yaml`. On the server, as root:

```bash
rechop-deploy production status
rechop-deploy production rollback production       # or the "Production" workflow with "rollback": removes the current release, does not migrate the database back
rechop-deploy preview down pr-80
rechop-deploy site-indian-coffee status
rechop-deploy site-indian-coffee rollback indian-coffee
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

3. The server. Paste the token of the tunnel after this line, which shows nothing:

   ```bash
   read -rs TUNNEL_TOKEN
   ```

   ```bash
   COPYFILE_DISABLE=1 tar --create --exclude='deploy-production' --exclude='deploy-preview' infra |
     ssh root@<address> "cd \$(mktemp -d) && tar --extract && TUNNEL_TOKEN='$TUNNEL_TOKEN' infra/setup.sh"
   ```

   Again after any change in this folder, without the token nor the keys, which the server keeps:

   ```bash
   git fetch origin && git archive origin/main infra |
     ssh root@<address> 'cd "$(mktemp -d)" && tar --extract && infra/setup.sh'
   ```

   It waits until no deploy is open, since a deploy comes through the tunnel it restarts, and holds the next ones; run a workflow again if it failed meanwhile. `✓ server ready` means that the gateways answer and that the tunnel is connected. A token or a version of cloudflared that cannot connect changes nothing in the tunnel in service. The gateways restart only when they or Bun changed, which closes `api.<domain>` and the previews for about a second. To go back, send the folder of the former commit: `git archive <commit> infra`. A setup older than #141 restarts the tunnel without a second connector, so the sites are cut for up to 30 seconds, and lets a preview hold the deploys.

4. GitHub. Repository variables, since the workflows read them outside of any environment: `DOMAIN`, the domain without a subdomain, and `SERVER_HOST_KEY`, given by `ssh root@<address> "cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub"`. Then, for each of the environments `Production` and `Preview`:

   | Name                                                                  | Value                                                                                       |
   | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
   | Secret `SERVER_SSH_KEY`                                               | `infra/deploy-production` or `infra/deploy-preview`; then delete the files from your disk   |
   | Secrets `TUNNEL_SERVICE_TOKEN_ID`, `TUNNEL_SERVICE_TOKEN_SECRET`      | Printed by `sst deploy`                                                                     |
   | `Production` only: secret `EDGE_PURGE_TOKEN`, variable `EDGE_ZONE_ID` | Printed by `sst deploy`; the token can only empty the zone's cache, which each deploy does  |
   | `Preview` only: variable `STRIPE_PREVIEW_ACCOUNT`                     | A connected account of the test mode, once its onboarding made it active                    |
   | Application secrets                                                   | Those the workflow names under `Pack the release`; `APP_DATABASE_PASSWORD` in production    |
   | Secret `BETTER_AUTH_SECRET`                                           | One value per environment: with production's, a preview could forge its sessions and tokens |

   The `RESEND_API_KEY` of `Preview` can only send: one with full access also reads the emails production sent, and the links in them. A preview gets a copy of production's database: any new column that holds a token goes into `.github/neon/masking-rules.json`.

   Restrict `Production` to the branch `main`: its SSH key reaches production. Then delete the repository secrets of the same names: every branch can read those.

5. Before the domain serves merchants:
   - `DATABASE_URL=<production url of the owner role> bun load/serve-domain.ts spice-world spice-world.<domain>` from `apps/server`
   - Google OAuth: the redirects `https://dashboard.<domain>/api/auth/callback/google`, for the dashboard, and `https://api.<domain>/stores/google/callback`, the one address the customers of every merchant come back to from Google, whatever the site they left
   - Stripe: a Connect webhook endpoint ("connected accounts" events) at `https://dashboard.<domain>/api/stripe/webhook` with the events of `CONNECT_EVENTS` (`apps/server/src/modules/payments/constants.ts`) and `STRIPE_API_VERSION`, then its signing secret as `STRIPE_CONNECT_WEBHOOK_SECRET` in the `Production` environment: the API does not start without it
   - Stripe, for the plans merchants pay to Rechop, on the platform account itself and in the mode of the key of `Production`: `STRIPE_SECRET_KEY=<key> bun load/stripe-plans.ts` from `apps/server` writes the products, their prices and the customer portal, and is run again after each change of `PLANS`, before its deploy (a checkout refuses to open while Stripe holds another price). Then a webhook endpoint ("your account" events) at `https://dashboard.<domain>/api/stripe/subscriptions` with the events of `BILLING_EVENTS` (`apps/server/src/modules/subscriptions/constants.ts`) and `STRIPE_API_VERSION`, its signing secret as `STRIPE_BILLING_WEBHOOK_SECRET` in the `Production` environment. `STRIPE_SECRET_KEY=<key> bun load/stripe-webhook.ts --billing <url>` opens it and prints the secret. In the Billing settings, retries last 2 weeks, then the subscription is cancelled. When production moves to a live key, run both again with it and empty the table `Subscription` in the same deploy: a customer of the test mode does not exist in the live one, so its row would keep a plan nobody pays
   - Google Maps server key: `Places API (New)` and `Address Validation API` allowed, no website restriction since the API calls Google, as the secret `GOOGLE_ADDRESS_KEY` in both environments
   - Resend: add the domain, copy its DNS records to Cloudflare without the proxy, then the address of `sender` in `apps/server/src/lib/brand.ts`
   - Passkeys are tied to the domain: accounts that have one must add it again

6. Once the CI has deployed through the tunnel, close port 22 in the provider's firewall. To run the setup again, or when the tunnel is down, open it there for your address alone, then close it; the provider's web console works without it.

## Website of a merchant

The server can also run the website of a merchant, on a name of the merchant's own domain: one Furin executable, built and deployed by the repository of the website. The first one is `indian-coffee`, tested on `nouveau.indiancoffee.fr`. It shares nothing with Rechop but the machine:

- its own system user (`rechop-site-<name>`), settings (`/etc/rechop-sites/<name>`), releases (`/opt/rechop-sites/<name>`, a disk of 2 GB in the file `/var/lib/rechop-disks/<name>.img`) and sockets (`/run/rechop-sites`). It keeps the protections of `rechop-app@.service`, and cannot read the settings, the releases nor the sockets of Rechop;
- 300 MB of memory a process, and a quarter of production's weight on the processor and the disk;
- its own SSH key, which only runs `rechop-deploy site-<name>`, and its own Cloudflare Access token, which can be revoked alone. Its deploys have their own lock, so they and Rechop's never wait for each other;
- the tunnel reaches it through `rechop-site-<name>.socket`, which root owns. `systemd-socket-proxyd` passes the connections on, as a user that opens the sockets of this website only: the tunnel can open the sockets of production, so if it opened the website's own socket, the website could replace it by a link to them.

Its workflow sends, as the user `rechop-deploy` and through `cloudflared access ssh`, `up <name> <commit>` with a `tar --zstd` archive of 256 MB at most on stdin: `env.json`, one flat object of strings, and `site/`, a copy of `.furin/build/bun`. The release is in service once `/_furin/health/ready` answers; until then, and if it never does, the one before stays. The files of `client` and `client-admin` stay served for 7 days after a newer release replaces them. The last three releases are kept.

The domain stays at its DNS host. Cloudflare for SaaS serves the name (`CustomHostname` in `sst.config.ts`): the merchant points it with a CNAME to `sites.<domain>`, which only leads to the tunnel and answers 404 itself. A website never gets a subdomain of `<domain>`: a browser would take it for the same site as the dashboard, and Rechop refuses to prove one, so nobody could sign in there nor pay.

What a website must know:

- **It is hidden from search engines.** Cloudflare adds `X-Robots-Tag: noindex, nofollow` to every answer of the names in `SITES` (`rechop-sites-noindex`). Its `robots.txt` must let robots in, or they never read that header.
- **It shares the limit of the public API with the storefront.** Both call `api.<domain>` from the address of this server, and `rechop-api-limit` allows 300 calls in 10 seconds to an address: keep the pages in a cache instead of calling the API for each visit. That rule covers every host, so no page may start with `/stores/`.
- **Rechop proves each name apart.** A proof of `indiancoffee.fr` says nothing of `nouveau.indiancoffee.fr`: without its own, nobody signs in to its back-office nor pays there.

### Add one

1. Is there room? As root on the server, when no deploy runs. Stop here if it prints `✗`: a deploy of the website and one of Rechop at once need the memory of both, and the website reserves 2 GB of disk.

   ```bash
   need=$((600 + $(awk '/^anon /{print int($2 / 1048576)}' /sys/fs/cgroup/rechop.slice/rechop-production.slice/memory.stat)))
   free=$(awk '/^MemAvailable/{print int($2 / 1024)}' /proc/meminfo)
   disk=$(df --output=avail --block-size=1M / | tail -1)
   [ "$free" -ge "$need" ] && [ "$disk" -ge 4000 ] && mark=✓ || mark=✗
   echo "$mark memory: $free MB available, $need needed. Disk: $((disk)) MB free, 4000 needed"
   ```

2. Add its name to `SITES` in `setup.sh`, and the same name with its address (`host`) to `SITES` in `sst.config.ts`, and merge. A name is a lowercase letter, then at most 18 lowercase letters, digits or hyphens. `indian-coffee` is already there.
3. Its key, from the root of an up-to-date `main`:

   ```bash
   ssh-keygen -t ed25519 -N '' -C '' -f infra/deploy-site-<name>
   ```

4. The server, with that public key. The private ones stay on your computer:

   ```bash
   COPYFILE_DISABLE=1 tar --create --exclude='deploy-production' --exclude='deploy-preview' --exclude='deploy-site-<name>' infra |
     ssh root@<address> 'cd "$(mktemp -d)" && tar --extract && infra/setup.sh'
   ```

5. Cloudflare. For the first website, an owner of the account opens the zone, SSL/TLS > Custom Hostnames > Enable: it asks for a means of payment, even on the free plan, where 100 names are included and each one more costs $0.10 a month. The token of `sst` needs two more rights on the zone, to edit its Transform Rules and its SSL and Certificates, beside the one to edit its Zone Settings (`rechop-https`).

   ```bash
   bunx sst diff --stage production
   bunx sst deploy --stage production       # prints <NAME>_TUNNEL_SERVICE_TOKEN_ID and _SECRET
   ```

   The diff must delete and replace nothing. For a website it creates two Access resources and a `CustomHostname`, and updates `rechop-tunnel-routes` and `rechop-ssh`. The first one also creates `rechop-dns-sites`, `rechop-sites-origin` and `rechop-sites-noindex`, which the next ones update. The zone holds a single set of response header rules: if one was made by hand in the dashboard, move it to `rechop-sites-noindex` first.

6. In the repository of the website: the secrets `SERVER_SSH_KEY` (`infra/deploy-site-<name>`, then delete it from your disk), `TUNNEL_SERVICE_TOKEN_ID` and `TUNNEL_SERVICE_TOKEN_SECRET`, and the variables `SERVER_HOST_KEY` and `DOMAIN`, the same as here. Put the secrets in an environment restricted to its main branch. Then its first deploy.
7. At the DNS host of the merchant, **only add** records, all below the new name: never change nor delete one that exists, and never move the name servers. `dig CAA` on the bare domain must answer nothing, or its records must allow Cloudflare's authorities. Custom Hostnames in Cloudflare shows the values:

   | Type | Name (for `nouveau.indiancoffee.fr`)          | Role                                                                                                  |
   | ---- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
   | TXT  | `_cf-custom-hostname.nouveau.indiancoffee.fr` | Cloudflare may serve the name. Can go once it is active                                               |
   | TXT  | `_acme-challenge.nouveau.indiancoffee.fr`     | Its first certificate: two records of this name, one per value. Cloudflare renews it alone afterwards |

8. Once both the hostname and the certificate are `Active`, try it before anyone can reach it:

   ```bash
   curl --include --connect-to '<host>:443:sites.<domain>:443' https://<host>/ | head -40
   ```

   It must answer 200 with `x-robots-tag: noindex, nofollow` and the page of the website. Stop if it is another page: the last route of the tunnel answers with Spice World, so the tunnel did not receive the name of the website. A 502 means that no release runs.

9. Then add the CNAME `<host>` to `sites.<domain>`, the same day, since Cloudflare can drop a name that does not point to it. Open the website.
10. For its back-office and its payments, the owner adds `https://<host>` to the sites of the store in the dashboard, then the TXT record it shows (`_rechop.<host>`) at the DNS host, beside the one of the bare domain.

### Move it to the main address of a merchant

The bare domain cannot be a CNAME, and Cloudflare serves one by address (apex proxying) on its Enterprise plan only. So the whole domain moves to a free Cloudflare zone, in three steps:

1. **The zone** (`MERCHANT_ZONES` in `sst.config.ts`, with `live: false`): every record of the current one, the bare domain under the key `apex` and `www` under `www`. The token of `sst` needs the rights to edit Zone and DNS on all the zones of the account. After `sst deploy`, compare the answers of the two name servers of Cloudflare with the current ones, record by record. No visitor sees anything.
2. **The name servers**, changed by the merchant at the registrar. The records still lead to the current website. A new record goes to both places until every resolver has followed, then in `sst.config.ts` only.
3. **The website**, on a day the merchant chooses: `live: true` sends the bare domain and `www` to the tunnel, proxied. Cloudflare then answers `www` with a 301 to the bare domain.

`indiancoffee.fr` is at step 2. Its certificate at Netlify expires on 2027-02-10 and renewed through the DNS of Netlify, so step 3 comes before that date.

Before step 3:

- the zone is active, and Cloudflare serves a certificate for the bare domain and `www`. The domain sends HSTS, so a minute without a certificate is a minute without a website:

  ```bash
  openssl s_client -connect sites.<domain>:443 -servername indiancoffee.fr </dev/null | openssl x509 -noout -dates -ext subjectAltName
  ```

- `https://indiancoffee.fr` is proven in Rechop, and the back-office of the website has a connection for that address;
- the release of the website names `https://indiancoffee.fr` as its own address. The sign-in to the back-office from `nouveau.indiancoffee.fr` stops at that point.

Then `bunx sst diff --stage production`: it updates the tunnel routes and the two records, and replaces and deletes nothing. After `sst deploy`, check the bare domain (200, no `x-robots-tag`), `www` and `http://` (301), a page of the menu and the sign-in to the back-office. `nouveau.indiancoffee.fr` keeps answering, hidden from search engines.

**To go back**, the fastest is the DNS page of the zone in Cloudflare: `@` to `apex-loadbalancer.netlify.com` and `www` to `indian-coffee.netlify.app`, both "DNS only". Browsers follow within 5 minutes. Then set `live: false`, so the next `sst deploy` keeps it. It works as long as the website and its certificate stay at Netlify: delete neither until the new one has answered for a few days.

### Remove one

Delete its records at the DNS host of the merchant, take its name out of both `SITES`, merge, run `bunx sst deploy --stage production`, then as root:

```bash
systemctl disable --now rechop-site-<name>.socket rechop-site-<name>.service $(systemctl list-units --all --plain --no-legend 'rechop-site-<name>@*' | cut -d' ' -f1)
umount /opt/rechop-sites/<name> && sed -i '\#^/var/lib/rechop-disks/<name>.img #d' /etc/fstab
rm -r /etc/systemd/system/rechop-site-<name>[.@]* /etc/rechop-sites/<name> /etc/rechop/deploy-site-<name>.pub /opt/rechop-sites/<name> /var/lib/rechop-sites/<name> /var/lib/rechop-disks/<name>.img
systemctl daemon-reload && userdel rechop-site-<name>
```

Run `setup.sh` again to drop its key.

## Backups

Each night, `backup.yaml` copies the whole production database as its owner, the only role row security does not bind, counts that every row of every table is in the copy, encrypts it for one public key and stores it in the R2 bucket `rechop-backups`, in the European Union. The bucket refuses to delete or replace a copy for 30 days, even to the token that writes it, then deletes it at 31.

A run fails when a row is missing, when the copy weighs less than half the one before, or when it reads more than 100 MB: 30 such nights take 3 of the 5 GB a month after which Neon's free plan suspends the database. It then sends an email twice: from GitHub, and from the Axiom monitor "Prod — 5xx responses" (`path` is `/backup`). A run GitHub never starts sends nothing: GitHub stops the schedule after 60 days without activity in the repository.

### Restore

Needs `brew install age postgresql@18`, the private key, and a copy downloaded from the bucket in Cloudflare (R2, `rechop-backups`, `postgres/`). The target must be an empty database: here a local one, to rehearse.

```bash
export PATH="$(brew --prefix postgresql@18)/bin:$PATH"
initdb -D /tmp/restore -U neondb_owner --auth=trust && pg_ctl -D /tmp/restore -o '-p 5499' -w start
createdb -h 127.0.0.1 -p 5499 -U neondb_owner restored
export RESTORE_URL=postgres://neondb_owner@127.0.0.1:5499/restored
bun infra/backup.ts restore <copy>.dump.age <private key file>     # prints the rows of each table, fails if one is missing
cd apps/server && DATABASE_URL=$RESTORE_URL APP_DATABASE_PASSWORD=$(openssl rand -hex 24) bun load/app-role.ts     # rechop_app only reads inside a merchant
```

Then delete everything: `pg_ctl -D /tmp/restore -m immediate stop; rm -r /tmp/restore <copy>.dump.age`.

After a real loss, give `RESTORE_URL` a new empty database of the Neon project, owned by `neondb_owner`, through its direct address (without `-pooler`), and check it. The accounts their owners deleted after the copy are back in it, sessions included: delete them again before any visitor reaches it.

1. Bring it to the schema of `main`, whose triggers finish each deletion: `cd apps/server && DATABASE_URL=$RESTORE_URL bun run db:migrate`. A copy made before the migration `storefront_accounts` (its `Customer` still has a `userId` column) holds customers on dashboard accounts, which that migration turns into accounts of their merchant: run steps 2 and 3 on it first, then migrate, or a customer who deleted their account after the copy comes back as an account of each merchant, where step 3 no longer finds them. On such a copy an id of step 4 can match no row: the customer bought as a guest after the copy, and the migration joined their account to that newer sheet, so their account of before is back and the log cannot name it. A copy made right after that migration is deployed never has this case: run the "Backup" workflow then, and restore no older copy unless nothing else is left.
2. List the deletions in Axiom, from an hour before the date of the copy, which is that of its upload and not of what it holds: `['rechop-logs'] | where action == "account_deleted" and environment == "production" | project _time, userId`. Each one is logged with the id of the account, never its email, just before it commits. The journal of the server holds the same lines, for the seconds Axiom may miss: `journalctl -o cat --since <date> | grep account_deleted | grep '"environment":"production"'`.
3. One statement per id, on `RESTORE_URL`: `DELETE FROM "user" WHERE id = '<userId>';`. These are accounts of the dashboard, which hold no order: the database does the rest, as it did the first time, and their sessions, passkeys and invitations go. Running it twice changes nothing. If one is refused because the account was then the only owner of a merchant, name the owner of today first.
4. The accounts customers deleted at a merchant are back too. List them the same way, `where action == "customer_deleted"`, which gives `customerId` (a customer a merchant forgot from the dashboard is logged the same way, with `by`), and run one statement per id: `UPDATE "Customer" SET email = NULL, name = NULL, "emailVerifiedAt" = NULL WHERE id = '<customerId>';`. The `Customer_forget` trigger drops their password, their Google account, their sessions, and empties their orders never paid. Then sign every customer out and forget their passwords and their Google accounts, since a token revoked after the copy would open its account again, a password replaced after it would be the old one again, and a Google account removed after it would be linked again: `TRUNCATE "CustomerSession", "CustomerCode", "CustomerLogin", "CustomerIdentity";`. They sign in again with a code, choose a password again if they want one, and their next sign-in with Google links it again.
5. Only then point the two `database_name=neondb` of `production.yaml` and `backup.yaml` at it, and run the "Production" workflow, which puts it in service.

6. Once it serves, the API settles the expired orders of the copy with Stripe, and those of a customer whose account was deleted then lose their buyer. This must end up empty; restart the API if Stripe did not answer the first time: `SELECT o.id FROM "Order" o JOIN "Customer" c ON c.id = o."customerId" WHERE c.email IS NULL AND o.status = 'PENDING';`.

What was written after the copy is lost: compare the orders with Stripe.

Axiom keeps the logs 30 days and a copy lives 31, so never put back a copy more than 28 days old: the ids of the first deletions after it may be gone. An older copy is only for reading.

### First installation

1. The key pair, on your computer. Without the private key every copy is lost: keep it in your password manager and in a second place offline, never in GitHub nor on the server.

   ```bash
   age-keygen -o rechop-backup.key
   age-keygen -y rechop-backup.key | gh variable set BACKUP_RECIPIENT --env Production
   ```

2. `bunx sst diff --stage production`, then `bunx sst deploy --stage production`: it prints `BACKUP_ENDPOINT`, `BACKUP_ACCESS_KEY_ID` and `BACKUP_SECRET_ACCESS_KEY`, each a secret of the `Production` environment.
3. Once `backup.yaml` is on `main`, `gh workflow run backup.yaml`. Run it a first time before setting the secrets: it fails, and both emails must arrive. Then set them, run it again and restore that copy.

## To know

- **Cloudflare keeps the shop's public pages.** The rule `rechop-shop-cache` in `sst.config.ts` covers `spice-world.<domain>`, `/shop/mcp` aside, and only keeps what the storefront declares public: carts and accounts are `no-store`. No write purges them: the storefront keeps a page for a bounded time (its ISR `expire`), as a merchant's own site would, and each deploy empties everything. A file a page shows is deleted `MAX_CDN_AGE_MINUTES` after it was replaced, so that time stays under it. Previews are not cached. A merchant's own domain on this zone must be added to the rule.
- **The storefront knows its store by its settings alone.** `deploy.ts` gives it `RECHOP_STORE_ID` and `RECHOP_API_URL`, from `env.json` (`front`, written by `pack.sh` from the workflow), and nothing else: the dashboard gets neither: no socket, no secret. It renders by calling `api.<domain>` (`api-pr-N.<domain>` for a preview) through Cloudflare, as the browsers do. An archive without them is refused.
- **`/shop/mcp` goes through the gateway.** The tunnel sends `spice-world.<domain>/shop/mcp` to the gateway, which removes what the caller sent (cookies, keys, tokens, `x-public-origin`, `x-proxy-secret`, `x-shopper-ip`), keeps `cf-connecting-ip`, sets `x-public-origin` to the shop's address and `x-proxy-secret`, the only proof the API believes it, and calls the production API. A preview's goes to its own API the same way, from `previews.ts`. `/etc/rechop` stays closed to both gateways, so `deploy.ts` gives each the secret of its stages in its own folder, `/etc/rechop-gateway` and `/etc/rechop-previews`, readable by that gateway alone, never by a preview nor the tunnel; `setup.sh` copies the secrets a deploy made before. Without its secret the shop MCP answers 503, 502 on a preview.
- **The storefront without a socket needed three steps, in this order**: `infra/setup.sh` (gateways that know `/shop/mcp`, a `deploy.ts` that refuses an archive without `RECHOP_STORE_ID`, the secrets shared), then `sst deploy --stage production` (the tunnel sends `/shop/mcp` to the gateway), then the merge, which deploys the storefront that no longer relays it. A tunnel changed before the setup sends `/shop/mcp` to the old gateway, which answers 404; a storefront deployed before the tunnel no longer relays it, 404 too, but the shop itself starts under either `deploy.ts`. Between the setup and the merge, a deploy of an older commit, production or a pull request not rebased, is refused and leaves the running release as it is.
- **Previews take payments on one permanent test account.** Their database is a copy of production's: `preview.yaml` marks every `PaymentAccount` `DISCONNECTED`, then gives Spice World's current one the account named by `STRIPE_PREVIEW_ACCOUNT`. Another merchant of the copy sells nothing there. A live key is refused outside production: the API does not start with one. Each preview opens its own Connect endpoint (`load/stripe-webhook.ts`) and deletes it when its PR closes; Stripe allows 16 endpoints on the platform account, production's two included if they are in the test mode, so at most about 14 PRs can be open at once. A preview opens no endpoint for the plans, and starts with every merchant on Free: a plan paid there shows once the owner is back on Settings, which reads Stripe again.
- **The tunnel's service tokens last one year.** After that the CI can no longer deploy nor roll back; what runs keeps running. Before their expiry, press "Refresh" on `rechop-ci`, and on the `rechop-site-<name>` of each website, in Cloudflare (Zero Trust, Access, Service credentials): the values stay the same.
- **A new `APP_DATABASE_PASSWORD` takes effect before the release that knows it.** The deploy that brings it changes the database role first: until the new release runs, about a minute later, the old one can no longer open a connection, and no release from before can be rolled back to. Change it only if it leaked, then run the "Production" workflow at a quiet time.
- **Previews have no Google sign-in.** Google only knows the address of production, and the button says so. Sign in there with an emailed code; a member then sets two-factor up again, since the preview cannot read production's. The account of `ADMIN_EMAIL` keeps it on without a secret, and only a preview signs in with an emailed code an account that has two-factor: whoever reads that mailbox enters the previews, never production.
- **Previews trust each other.** They share one system user, so the code of one can reach the sockets and settings of another. They cannot reach production's, nor the lock of the deploys, nor the gateways: `rechop-gateway` leads to production, `rechop-previews` to the previews and nowhere else, so a preview that replaces its socket by a link to production gets nothing. Only open pull requests to people you trust with the preview secrets.
- **A lost Stripe event or order email catches up by itself.** Stripe sends an event again for 3 days, and the page a customer comes back to settles the order. When the API starts, it settles the expired orders, sends the missing emails of the last 23 hours and reads the refunds and disputes of the last 30 days: after a broken webhook, restart the API to catch up. There is no scheduled job. A failure is logged as `Sweep failed`. After a rollback to a release older than the sweep (#117), run the two `update` of "Count the copied orders as emailed" in `preview.yaml` on the production database before deploying again: that release marks no email as sent, so the next one would send those of the last 23 hours twice.
- **`app.<domain>` and `shop.<domain>` are the former addresses.** Cloudflare redirects them, path and query kept, to `dashboard.<domain>` and `spice-world.<domain>`, and `www.<domain>` to `<domain>` (`rechop-moved-hosts` in `sst.config.ts`). Stripe and the MCP clients need the new address: Stripe follows no redirect, and a token is only valid for the address it was issued for.
- **The landing's film is on R2**, in the bucket `rechop-media` served by `media.<domain>`: Cloudflare's terms want videos on its own storage, not passed through its cache from this server. Browsers keep a file for a year, so a new film gets a new name, then `FILMS` in `apps/landing/src/lib/site.ts` changes:

  ```bash
  bunx wrangler r2 object put rechop-media/film/rechop-fr-<start of its SHA-256>.mp4 --remote --file <file> \
    --content-type video/mp4 --cache-control 'public, max-age=31536000, immutable'
  ```

- **`api.<domain>` is written in the websites of the merchants.** Never change it. The gateway lets through `/stores/*` and `/openapi/public`, answers 404 to the rest, and removes the cookies, the keys and the tokens, which no public route reads, but one: `Authorization: Bearer rcs_…`, the session of a merchant's customer, which opens that customer's account in one store and nothing of the dashboard. On `/stores/google/` alone, it also lets through the cookies `__Host-rcs_google_…`, the sealed state of a customer's sign-in with Google, which ties the return of Google to the browser that left: the gateway of before this rule removes them, and every sign-in with Google then ends on the error page of Rechop, so run `setup.sh` again after the pull request that adds it. The dashboard keeps its own address, `dashboard.<domain>/api`. A `GET` goes to the other API process when one does not answer; a `POST` only when it could not even be sent.
- **A plan is given for free with a Stripe promotion code**, never in the code nor the database. On the platform account, create a coupon of 100 % with the duration `forever` (any shorter one ends in a failed payment, since no card is asked), limited to the product of the plan offered (without that, the owner could choose Max with a code meant for Pro, or move to it later), then a promotion code on it limited to one redemption. The merchant's owner chooses the plan on Settings and types the code on Stripe's page, which then asks for no card: the plan, its limits and its fee follow like a paid one, at 0 €. A code belongs to the mode of its key: when production moves to a live key, `Subscription` is emptied, so create it again and have the owner use it again.
- **Cloudflare answers most reads of the public API.** The second rule of `rechop-shop-cache` keeps a `GET` of `api.<domain>` as long as the API declares it public, a minute, and nothing else: a refusal has no `Cache-Control`, a `POST` and everything personal is `no-store`. A change shows within that minute, without a purge. `rechop-api-limit` stops an address past 300 calls in 10 seconds, for 10 seconds, kept answers included, before they reach the server. The free plan has a single rule of this kind, per address and by path only, so it covers every path under `/stores/`: no page of an app may start with it. The dashboard calls the API under `/api/`, out of its reach; the storefront calls `api.<domain>`, and every page it renders counts against the address of this server.
- **The rest of `*.<domain>` belongs to the previews.** The platform store uses `spice-world.<domain>` or its own domain, not another subdomain of this one.

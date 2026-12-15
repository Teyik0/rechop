# VPS gateway

One Bun process serves the dashboard, the storefront and the API:

- `infra/gateway.ts` listens on a Unix socket (`SOCKET_PATH`) and dispatches requests by `Host` to the Furin apps built with `furin build --target bun --output app`.
- The API app listens on a second Unix socket (`API_SOCKET`); the fronts proxy `/api/*`, `/mcp`, `/shop/mcp` and `/.well-known/*` to it.
- Only `cloudflared` talks to the gateway. It publishes `app.` and `shop.` through a Cloudflare Tunnel pointing at `unix:$SOCKET_PATH`, so the VPS opens no inbound port.

## Local

```sh
bun install
bun scripts/thread-env.ts up
bun run build:vps
bun start
```

`bun start` loads `apps/server/.env`, `apps/dashboard/.env` and `apps/storefront/.env`, defaults the hosts to `app.localhost` and `shop.localhost`, and places both sockets in `.gateway/`.
Request the apps with their host:

```sh
curl --unix-socket .gateway/gateway.sock -H "Host: app.localhost" http://localhost/signin
```

## Deploy

`bun run build:vps` builds a self-contained bundle under `dist/vps/`:

- `dist/vps/infra/gateway.js`: the gateway, bundled with its own dependencies;
- `dist/vps/apps/server/dist/app.js`: the API app;
- `dist/vps/apps/{dashboard,storefront}/.furin/build/bun/`: the importable Furin apps with their client and public assets.

Copy `dist/vps/` to the VPS and run `bun dist/vps/infra/gateway.js` from a systemd unit (Bun on the host is the only runtime dependency). Run database migrations from CI or from the repository before starting the new release. Example environment:

```dotenv
NODE_ENV=production
SOCKET_PATH=/run/rechop/gateway.sock
API_SOCKET=/run/rechop/api.sock
DASHBOARD_HOST=app.example.com
STOREFRONT_HOST=shop.example.com
API_URL=http://localhost:3001
BEHIND_EDGE=1
PROXY_SECRET=
DATABASE_URL=
UPLOADTHING_TOKEN=
BETTER_AUTH_SECRET=
BETTER_AUTH_URL=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
RESEND_API_KEY=
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_PUBLISHABLE_KEY=
AXIOM_TOKEN=
```

Example Cloudflare Tunnel ingress:

```yaml
tunnel: <tunnel-id>
credentials-file: /etc/cloudflared/<tunnel-id>.json
ingress:
  - hostname: app.example.com
    service: unix:/run/rechop/gateway.sock
  - hostname: shop.example.com
    service: unix:/run/rechop/gateway.sock
  - service: http_status:404
```

Example systemd unit:

```ini
[Unit]
Description=Rechop gateway
After=network-online.target

[Service]
User=rechop
Group=rechop
WorkingDirectory=/opt/rechop/current
EnvironmentFile=/etc/rechop/env
RuntimeDirectory=rechop
RuntimeDirectoryMode=0750
UMask=0007
ExecStart=/usr/local/bin/bun /opt/rechop/current/dist/vps/infra/gateway.js
Restart=always
RestartSec=2
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/run/rechop

[Install]
WantedBy=multi-user.target
```

Add the `cloudflared` user to the `rechop` group so it can reach the gateway socket.

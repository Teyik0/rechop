#!/usr/bin/env bash
# Writes the built apps and their settings, read from the environment, to one archive: infra/pack.sh <file>
set -euo pipefail
cd "$(dirname "$0")/.."

tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
ln -s "$PWD/apps/server/dist/server" "$tmp/server"
for app in dashboard storefront landing; do
  ln -s "$PWD/apps/$app/.furin/build/bun" "$tmp/$app"
done
jq --null-input '
  def given: with_entries(select((.value // "") != ""));
  env | {
    api: {
      AI_API_KEY, AXIOM_TOKEN, BETTER_AUTH_PRODUCTION_URL, BETTER_AUTH_SECRET, BETTER_AUTH_URL,
      DASHBOARD_URL, DATABASE_URL, GOOGLE_ADDRESS_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET,
      OAUTH_PROXY_SECRET, RESEND_API_KEY, STRIPE_PUBLISHABLE_KEY, STRIPE_SECRET_KEY,
      STRIPE_CONNECT_WEBHOOK_SECRET, UPLOADTHING_TOKEN
    } | given,
    front: { EDGE_PURGE_TOKEN, EDGE_ZONE_ID, GOOGLE_MAPS_KEY } | given
  }' >"$tmp/env.json"
(umask 077 && tar --create --zstd --dereference --hard-dereference --file "$1" --directory "$tmp" env.json server dashboard storefront landing)

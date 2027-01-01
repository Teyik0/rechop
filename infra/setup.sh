#!/usr/bin/env bash
# Prepares a Debian or Ubuntu server, or brings one up to date: running it again changes nothing.
# See README.md for the command that sends this folder to the server and runs it.
set -euo pipefail
cd "$(dirname "$0")"

BUN_VERSION=1.5.0
# The websites of merchants this server runs: a lowercase letter, then at most 18 lowercase letters, digits or
# hyphens. sst.config.ts gives each of these names its address.
SITES=(indian-coffee)
export DEBIAN_FRONTEND=noninteractive

if [ "$(uname -m)" != x86_64 ]; then
  echo "the CI builds for x86_64, this server is $(uname -m)" >&2
  exit 1
fi

# One deploy or setup at a time. Behind /etc/rechop, which root alone opens: flock needs no right to write,
# so a preview that could read the file could hold it.
install -d -m 700 /etc/rechop
# The websites have their own lock: their deploys and those of Rechop never wait for each other.
exec 7>/etc/rechop/sites.lock 8>/etc/rechop/setup.lock 9>/etc/rechop/deploy.lock
flock --nonblock 8 || { echo "✗ another setup is running" >&2; exit 1; }
# Takes both locks once no deploy is open. One that waits for the lock counts too: it came through the tunnel, whose
# restart would cut it.
between_deploys() {
  for _ in $(seq 900); do
    flock --unlock 7
    flock --unlock 9
    if ! pgrep --uid rechop-deploy >/dev/null 2>&1 && flock --nonblock 9 && flock --nonblock 7; then return; fi
    sleep 1
  done
  echo "✗ the user rechop-deploy has been busy for 15 minutes" >&2
  exit 1
}
between_deploys

apt-get update -qq
apt-get install -y -qq ca-certificates curl procps sudo unattended-upgrades unzip util-linux zstd >/dev/null

if [ "$(bun --version 2>/dev/null || true)" != "$BUN_VERSION" ] || [ ! -x /usr/local/bin/bun ]; then
  target=bun-linux-x64
  tmp=$(mktemp -d)
  release="https://github.com/oven-sh/bun/releases/download/bun-v$BUN_VERSION"
  curl -fsSL "$release/$target.zip" -o "$tmp/$target.zip"
  curl -fsSL "$release/SHASUMS256.txt" | grep " $target.zip\$" | (cd "$tmp" && sha256sum --check --quiet)
  unzip -q "$tmp/$target.zip" -d "$tmp"
  install -m 755 "$tmp/$target/bun" /usr/local/bin/bun
  rm -r "$tmp"
fi

# The logs of the server (the API's included) are kept 30 days, as Rechop's privacy policy says.
install -d -m 755 /etc/systemd/journald.conf.d
journald=$(printf '[Journal]\nMaxRetentionSec=30day\nMaxFileSec=1day\n')
if [ "$(cat /etc/systemd/journald.conf.d/rechop.conf 2>/dev/null || true)" != "$journald" ]; then
  printf '%s\n' "$journald" >/etc/systemd/journald.conf.d/rechop.conf
  systemctl restart systemd-journald
fi

curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' \
  >/etc/apt/sources.list.d/cloudflared.list
apt-get update -qq
apt-get install -y -qq cloudflared >/dev/null

for user in rechop-production rechop-preview rechop-previews rechop-gateway rechop-tunnel "${SITES[@]/#/rechop-site-}"; do
  id "$user" >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "$user"
done
id rechop-deploy >/dev/null 2>&1 || useradd --system --user-group --create-home --shell /bin/sh rechop-deploy

install -d -m 755 /opt/rechop /opt/rechop/infra /opt/rechop/releases /var/lib/rechop
install -m 644 deploy.ts gateway.ts previews.ts shop-mcp.ts /opt/rechop/infra/

# A website reads its own releases, no other user but root does, and root alone reads its settings.
install -d -m 755 /etc/rechop-sites /opt/rechop-sites /var/lib/rechop-sites
install -d -m 700 /var/lib/rechop-disks
for site in "${SITES[@]}"; do
  install -d -m 700 "/etc/rechop-sites/$site"
  # Its releases have a disk of their own, a file of 2 GB: full, it stops the deploys of this website and no other.
  disk=/var/lib/rechop-disks/$site.img
  home=/opt/rechop-sites/$site
  install -d -m 755 "$home"
  if ! mountpoint --quiet "$home"; then
    if [ ! -f "$disk" ]; then
      fallocate -l 2G "$disk.new"
      mkfs.ext4 -q -m 0 "$disk.new"
      mv "$disk.new" "$disk"
    fi
    grep -q "^$disk " /etc/fstab || echo "$disk $home ext4 loop,nodev,nosuid,nofail 0 2" >>/etc/fstab
    mount "$home"
    rm -rf "$home/lost+found"
  fi
  chown "root:rechop-site-$site" "$home"
  chmod 750 "$home"
done

# The gateways send each stage's proxy secret with /shop/mcp: deploy.ts shares a copy with the one that serves the
# stage, since /etc/rechop stays closed to them. These copy the secrets a deploy made before.
install -d -m 700 -o rechop-gateway -g rechop-gateway /etc/rechop-gateway
install -d -m 700 -o rechop-previews -g rechop-previews /etc/rechop-previews
for secret in /etc/rechop/*.secret; do
  case $secret in
    */production.secret) install -m 600 -o rechop-gateway -g rechop-gateway "$secret" /etc/rechop-gateway/ ;;
    */pr-*.secret) install -m 600 -o rechop-previews -g rechop-previews "$secret" /etc/rechop-previews/ ;;
  esac
done

# One deploy at a time: two at once would double the memory twice. The archive is received
# before the lock, so a stuck upload cannot keep production from deploying.
cat >/usr/local/bin/rechop-deploy <<'SH'
#!/bin/sh
umask 022
archive=/dev/null
lock=/etc/rechop/deploy.lock
size=1G
case ${1:-} in site-*) lock=/etc/rechop/sites.lock size=256M ;; esac
case "$* ${SSH_ORIGINAL_COMMAND:-}" in
  *" up "*)
    # A website has one archive at a time on the disk.
    if [ "$size" = 256M ]; then
      exec 7>"/etc/rechop/$1.upload"
      flock --wait 900 7 || { echo "✗ another deploy has run for 15 minutes" >&2; exit 1; }
    fi
    archive=$(mktemp /var/tmp/rechop-XXXXXX)
    trap 'rm "$archive"' EXIT
    trap 'exit 1' HUP INT TERM
    timeout 300 head --bytes="$size" >"$archive" || { echo "✗ the archive did not arrive within 5 minutes" >&2; exit 1; }
    ;;
esac
flock --wait 900 --conflict-exit-code 75 "$lock" \
  /usr/local/bin/bun /opt/rechop/infra/deploy.ts "$@" <"$archive"
code=$?
[ "$code" -ne 75 ] || echo "✗ another deploy has run for 15 minutes" >&2
exit "$code"
SH
chmod 755 /usr/local/bin/rechop-deploy

# The CI keys can only run rechop-deploy, each for its own scope: no shell, no forwarding.
scopes=(production preview "${SITES[@]/#/site-}")
{
  echo 'Defaults!/usr/local/bin/rechop-deploy env_keep += "SSH_ORIGINAL_COMMAND"'
  printf 'rechop-deploy ALL=(root) NOPASSWD: /usr/local/bin/rechop-deploy %s\n' "${scopes[@]}"
} >/etc/sudoers.d/rechop-deploy
chmod 440 /etc/sudoers.d/rechop-deploy
visudo --check --quiet --file /etc/sudoers.d/rechop-deploy
keys=/home/rechop-deploy/.ssh/authorized_keys
install -d -m 700 -o rechop-deploy -g rechop-deploy "$(dirname "$keys")"
for scope in "${scopes[@]}"; do
  if [ -f "deploy-$scope.pub" ]; then
    install -m 600 "deploy-$scope.pub" /etc/rechop/
  fi
  if [ -f "/etc/rechop/deploy-$scope.pub" ]; then
    echo "restrict,command=\"sudo /usr/local/bin/rechop-deploy $scope\" $(cat "/etc/rechop/deploy-$scope.pub")"
  fi
done >"$keys"
chown rechop-deploy:rechop-deploy "$keys"
chmod 600 "$keys"

cat >/etc/ssh/sshd_config.d/10-rechop.conf <<'SSH'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
SSH
systemctl try-reload-or-restart ssh

cat >/etc/apt/apt.conf.d/20auto-upgrades <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Origins-Pattern { "site=pkg.cloudflare.com"; };
APT

# A deploy runs two releases at once for a few seconds.
if [ -z "$(swapon --show --noheadings)" ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi

for scope in production preview; do
  sed "s/SCOPE/$scope/g" systemd/rechop-app@.service >"/etc/systemd/system/rechop-$scope@.service"
  install -m 644 "systemd/rechop-$scope.slice" /etc/systemd/system/
done
install -m 644 systemd/rechop-previews.service systemd/rechop-gateway.service systemd/rechop-site.slice /etc/systemd/system/
sockets=()
changed_sites=()
for site in "${SITES[@]}"; do
  unit=/etc/systemd/system/rechop-site-$site
  sed "s/SCOPE/site-$site/g" systemd/rechop-app@.service >"$unit@.service"
  install -d -m 755 "$unit@.service.d"
  sed "s/NAME/$site/g" systemd/rechop-site.conf >"$unit@.service.d/site.conf"
  sockets+=("rechop-site-$site.socket")
  before=$(cat "$unit".{socket,service} 2>/dev/null | sha256sum || true)
  for kind in socket service; do
    sed "s/NAME/$site/g" "systemd/rechop-site.$kind" >"$unit.$kind"
  done
  [ "$before" = "$(cat "$unit".{socket,service} | sha256sum)" ] || changed_sites+=("$site")
done
systemctl daemon-reload
for site in "${changed_sites[@]}"; do
  systemctl stop "rechop-site-$site.service"
  systemctl restart "rechop-site-$site.socket"
done
[ ${#sockets[@]} -eq 0 ] || systemctl enable --now --quiet "${sockets[@]}"
systemctl enable --quiet rechop-previews rechop-gateway
# A restart closes the public API for a moment: only for a change, or when this script did not start what runs, since
# an older one may have.
gateways() {
  systemctl show --property=InvocationID --value rechop-previews rechop-gateway
  cat /usr/local/bin/bun gateway.ts previews.ts shop-mcp.ts systemd/rechop-{gateway,previews}.service | sha256sum
}
started=/etc/rechop/gateways.started
if [ "$(cat "$started" 2>/dev/null || true)" != "$(gateways)" ]; then
  systemctl restart rechop-previews rechop-gateway
  gateways >"$started"
fi
systemctl start rechop-previews rechop-gateway

answers() {
  status=$(curl --silent --output /dev/null --write-out '%{http_code}' --retry 30 --retry-delay 1 --retry-max-time 30 \
    --retry-all-errors --max-time 5 --unix-socket /run/rechop/gateway/http.sock "http://$2" || true)
  [ "$status" = "$1" ] || { echo "✗ the gateway answers $status to $2, not $1" >&2; exit 1; }
}
answers 404 no-preview.local/ # from previews.ts, so both gateways run
[ ! -L /var/lib/rechop/production/api-1.sock ] || answers 200 api.local/openapi/public

# A second connector carries the traffic while the first restarts. It runs the new version with the new unit and
# token: if it cannot connect, the tunnel in service, its unit and its token stay as they are.
token=/etc/rechop/tunnel.token
candidate=$token
if [ -n "${TUNNEL_TOKEN:-}" ]; then
  candidate=$token.next
  (umask 077 && printf %s "$TUNNEL_TOKEN" >"$candidate")
fi
# A name of its own: one left by a run that stopped half way keeps the traffic until the end, and would accept any token.
spare=rechop-tunnel-spare-$$
unit=/run/systemd/system/$spare.service
if [ -f "$candidate" ]; then
  sed "s|$token|$candidate|; s/^Restart=.*/Restart=no/" systemd/rechop-tunnel.service >"$unit"
  systemctl daemon-reload
  if ! systemctl start "$spare"; then
    journalctl --unit="$spare" --lines=10 --no-pager --output=cat >&2
    rm -f "$token.next" "$unit"
    echo "✗ the new tunnel does not connect, the one in service was left as it is" >&2
    exit 1
  fi
  [ "$candidate" = "$token" ] || mv "$candidate" "$token"
fi
install -m 644 systemd/rechop-tunnel.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --quiet rechop-tunnel
between_deploys
if ! systemctl restart rechop-tunnel; then
  echo "✗ rechop-tunnel does not connect: until the next reboot, $spare carries the traffic" >&2
  exit 1
fi
if [ -f "$unit" ]; then
  between_deploys
  systemctl stop 'rechop-tunnel-spare-*'
  rm /run/systemd/system/rechop-tunnel-spare-*.service
  systemctl daemon-reload
fi
if ! systemctl is-active --quiet rechop-tunnel; then
  echo "no tunnel yet: run this again with TUNNEL_TOKEN"
  exit
fi
echo "✓ server ready: $(bun --version), $(cloudflared --version | cut -d' ' -f3)"

// biome-ignore-all lint/correctness/noUnusedInstantiation: Pulumi constructors register resources through side effects.
/// <reference path="./.sst/platform/config.d.ts" />
// biome-ignore-all lint/correctness/noUndeclaredVariables: sst specific
// biome-ignore-all lint/suspicious/useAwait: sst specific
export default $config({
  app(input) {
    return {
      name: "spice-world",
      home: "cloudflare",
      removal: input?.stage === "production" ? "retain" : "remove",
      providers: {
        neon: { version: "0.13.0", apiKey: process.env.NEON_API_KEY },
      },
    };
  },
  async run() {
    const neonProject = new neon.Project("spice-world-db", {
      name: "spice-world-db",
      pgVersion: 18,
      regionId: "aws-eu-central-1",
      orgId: "org-crimson-shadow-55928194",
      historyRetentionSeconds: 21_600, // 6 hours (free tier limit)
    });
    const devBranch = new neon.Branch("spice-world-db-dev", {
      projectId: neonProject.id,
      name: "dev",
      parentId: neonProject.defaultBranchId,
    });
    new neon.Endpoint("spice-world-db-dev-endpoint", {
      projectId: neonProject.id,
      branchId: devBranch.id,
      type: "read_write",
    });
    const tunnel = $app.stage === "production" ? cloudflareTunnel() : undefined;
    const backups =
      $app.stage === "production" ? await databaseBackups() : undefined;
    // Auto-start dev servers
    new sst.x.DevCommand("Server", {
      dev: {
        autostart: true,
        command: "sst shell bun run dev",
        directory: "apps/server",
        title: "Elysia Server",
      },
    });
    new sst.x.DevCommand("Dashboard", {
      dev: {
        autostart: true,
        command: "sst shell bun run dev",
        directory: "apps/dashboard",
        title: "Furin Dashboard",
      },
    });
    new sst.x.DevCommand("Storefront", {
      dev: {
        autostart: true,
        command: "sst shell bun run dev",
        directory: "apps/storefront",
        title: "Furin Storefront",
      },
    });
    new sst.x.DevCommand("Landing", {
      dev: {
        autostart: true,
        command: "bun run dev",
        directory: "apps/landing",
        title: "Furin Landing",
      },
    });
    return { NEON_PROJECT_ID: neonProject.id, ...tunnel, ...backups };
  },
});

const CACHE_PURGE = "e17beae8b8cb423a99b1730f21238bed";
const BUCKET_ITEM_WRITE = "2efd5506f9c8494dacb1fa10a3e7d5b6";
const DAY_SECONDS = 86_400;
const SITES = [{ name: "indian-coffee", host: "nouveau.indiancoffee.fr" }];
const MERCHANT_ZONES = [
  {
    merchant: "indian-coffee",
    domain: "indiancoffee.fr",
    live: true as boolean,
    records: [
      {
        key: "apex",
        type: "CNAME",
        name: "indiancoffee.fr",
        content: "apex-loadbalancer.netlify.com",
      },
      {
        key: "www",
        type: "CNAME",
        name: "www.indiancoffee.fr",
        content: "indian-coffee.netlify.app",
      },
      {
        key: "nouveau",
        type: "CNAME",
        name: "nouveau.indiancoffee.fr",
        content: "sites.rechop.app",
      },
      {
        key: "proof",
        type: "TXT",
        name: "_rechop.indiancoffee.fr",
        content:
          '"rechop-verify=d7366571421fb81d3e3d911a3afc64f19909424bf8097dec3663d990cc4698a8"',
      },
      {
        key: "nouveau-proof",
        type: "TXT",
        name: "_rechop.nouveau.indiancoffee.fr",
        content:
          '"rechop-verify=2c8db02a1c0ddce650994362b86bf27f8b6525976a6b958d19392eca215ba8d8"',
      },
      {
        key: "nouveau-hostname",
        type: "TXT",
        name: "_cf-custom-hostname.nouveau.indiancoffee.fr",
        content: '"89040166-5c48-4eb9-88da-ffae9ebd9fbb"',
      },
      {
        key: "nouveau-certificate-1",
        type: "TXT",
        name: "_acme-challenge.nouveau.indiancoffee.fr",
        content: '"unsBX1Xp6LIq8j7kUtlcAmHiOAWbE0EM-nks2tU0-UY"',
      },
      {
        key: "nouveau-certificate-2",
        type: "TXT",
        name: "_acme-challenge.nouveau.indiancoffee.fr",
        content: '"YkcTUehRsfil0Th0MK4bV8NEgwLZjkfg9u5LKMrS4D8"',
      },
    ],
  },
];

async function databaseBackups() {
  const { createHash } = await import("node:crypto");
  const accountId = process.env.CLOUDFLARE_DEFAULT_ACCOUNT_ID as string;
  const jurisdiction = "eu";
  const bucket = new cloudflare.R2Bucket("rechop-backups", {
    accountId,
    name: "rechop-backups",
    jurisdiction,
  });
  new cloudflare.R2BucketLock("rechop-backups-lock", {
    accountId,
    bucketName: bucket.name,
    jurisdiction,
    rules: [
      {
        id: "keep-30-days",
        enabled: true,
        prefix: "",
        condition: { type: "Age", maxAgeSeconds: 30 * DAY_SECONDS },
      },
    ],
  });
  new cloudflare.R2BucketLifecycle("rechop-backups-expiry", {
    accountId,
    bucketName: bucket.name,
    jurisdiction,
    rules: [
      {
        id: "delete-after-31-days",
        enabled: true,
        conditions: { prefix: "" },
        deleteObjectsTransition: {
          condition: { type: "Age", maxAge: 31 * DAY_SECONDS },
        },
      },
    ],
  });
  const token = new cloudflare.AccountToken("rechop-backups-token", {
    accountId,
    name: "rechop-backups",
    policies: [
      {
        effect: "allow",
        permissionGroups: [{ id: BUCKET_ITEM_WRITE }],
        resources: bucket.name.apply((name) =>
          JSON.stringify({
            [`com.cloudflare.edge.r2.bucket.${accountId}_${jurisdiction}_${name}`]:
              "*",
          }),
        ),
      },
    ],
  });
  return {
    BACKUP_ENDPOINT: `https://${accountId}.${jurisdiction}.r2.cloudflarestorage.com`,
    BACKUP_ACCESS_KEY_ID: token.id,
    BACKUP_SECRET_ACCESS_KEY: token.value.apply((value) =>
      createHash("sha256").update(value).digest("hex"),
    ),
  };
}

function cloudflareTunnel() {
  const accountId = process.env.CLOUDFLARE_DEFAULT_ACCOUNT_ID as string;
  const domain = "rechop.app";
  const { zoneId } = cloudflare.getZoneOutput({ filter: { name: domain } });
  new cloudflare.ZoneSetting("rechop-https", {
    zoneId,
    settingId: "always_use_https",
    value: "on",
  });
  const media = new cloudflare.R2Bucket("rechop-media", {
    accountId,
    name: "rechop-media",
  });
  new cloudflare.R2CustomDomain("rechop-media-domain", {
    accountId,
    bucketName: media.name,
    domain: `media.${domain}`,
    enabled: true,
    minTls: "1.2",
    zoneId,
  });
  const sockets = "unix:/var/lib/rechop/production";
  const tunnel = new cloudflare.ZeroTrustTunnelCloudflared("rechop-tunnel", {
    accountId,
    name: "rechop",
    configSrc: "cloudflare",
  });
  const movedHosts = new cloudflare.Ruleset("rechop-moved-hosts", {
    zoneId,
    name: "rechop-moved-hosts",
    kind: "zone",
    phase: "http_request_dynamic_redirect",
    rules: [
      { from: "app", to: `dashboard.${domain}` },
      { from: "shop", to: `spice-world.${domain}` },
      { from: "www", to: domain },
    ].map(({ from, to }) => ({
      ref: `moved_${from}`,
      expression: `http.host eq "${from}.${domain}"`,
      action: "redirect",
      actionParameters: {
        fromValue: {
          statusCode: 308,
          targetUrl: {
            expression: `concat("https://${to}", http.request.uri.path)`,
          },
          preserveQueryString: true,
        },
      },
    })),
  });
  const routes = new cloudflare.ZeroTrustTunnelCloudflaredConfig(
    "rechop-tunnel-routes",
    {
      accountId,
      tunnelId: tunnel.id,
      config: {
        ingresses: [
          { hostname: domain, service: `${sockets}/site.sock` },
          { hostname: `dashboard.${domain}`, service: `${sockets}/app.sock` },
          {
            hostname: `spice-world.${domain}`,
            path: "^/shop/mcp$",
            service: "unix:/run/rechop/gateway/http.sock",
          },
          {
            hostname: `spice-world.${domain}`,
            service: `${sockets}/shop.sock`,
          },
          { hostname: `ssh.${domain}`, service: "ssh://localhost:22" },
          ...[
            ...SITES,
            ...MERCHANT_ZONES.map(({ domain: host, merchant: name }) => ({
              host,
              name,
            })),
          ].map(({ host, name }) => ({
            hostname: host,
            service: `unix:/run/rechop-sites/${name}.sock`,
          })),
          { hostname: `sites.${domain}`, service: "http_status:404" },
          {
            hostname: `*.${domain}`,
            service: "unix:/run/rechop/gateway/http.sock",
          },
          { service: `${sockets}/shop.sock` },
        ],
      },
    },
    { dependsOn: [movedHosts] },
  );
  merchantZones(tunnel, routes);
  const dns = [
    { name: domain, resource: "site" },
    { name: `dashboard.${domain}`, resource: "app" },
    { name: `spice-world.${domain}`, resource: "shop" },
    { name: `ssh.${domain}`, resource: "ssh" },
    { name: `sites.${domain}`, resource: "sites" },
    { name: `*.${domain}`, resource: "previews" },
  ];
  const records = dns.map(
    ({ name, resource }) =>
      new cloudflare.DnsRecord(`rechop-dns-${resource}`, {
        zoneId,
        name,
        type: "CNAME",
        content: $interpolate`${tunnel.id}.cfargotunnel.com`,
        proxied: true,
        ttl: 1,
      }),
  );
  const sitesOrigin = new cloudflare.CustomHostnameFallbackOrigin(
    "rechop-sites-origin",
    { zoneId, origin: `sites.${domain}` },
    { dependsOn: records },
  );
  for (const { host, name } of SITES) {
    new cloudflare.CustomHostname(
      `rechop-site-${name}-host`,
      {
        zoneId,
        hostname: host,
        ssl: { method: "txt", type: "dv", settings: { minTlsVersion: "1.2" } },
      },
      { dependsOn: [sitesOrigin] },
    );
  }
  new cloudflare.Ruleset("rechop-sites-noindex", {
    zoneId,
    name: "rechop-sites-noindex",
    kind: "zone",
    phase: "http_response_headers_transform",
    rules: SITES.map(({ host, name }) => ({
      ref: `noindex_${name.replaceAll("-", "_")}`,
      expression: `http.host eq "${host}"`,
      action: "rewrite",
      actionParameters: {
        headers: {
          "X-Robots-Tag": { operation: "set", value: "noindex, nofollow" },
        },
      },
    })),
  });
  new cloudflare.Ruleset("rechop-shop-cache", {
    zoneId,
    name: "rechop-shop-cache",
    kind: "zone",
    phase: "http_request_cache_settings",
    rules: [
      {
        ref: "shop_pages",
        expression: `http.host eq "spice-world.${domain}" and http.request.uri.path ne "/shop/mcp"`,
        action: "set_cache_settings",
        actionParameters: {
          cache: true,
          edgeTtl: { mode: "bypass_by_default" },
          browserTtl: { mode: "respect_origin" },
        },
      },
      {
        ref: "public_api",
        expression: `http.host eq "api.${domain}"`,
        action: "set_cache_settings",
        actionParameters: {
          cache: true,
          edgeTtl: { mode: "bypass_by_default" },
          browserTtl: { mode: "respect_origin" },
        },
      },
    ],
  });
  new cloudflare.Ruleset("rechop-api-limit", {
    zoneId,
    name: "rechop-api-limit",
    kind: "zone",
    phase: "http_ratelimit",
    rules: [
      {
        ref: "public_api",
        expression: 'starts_with(http.request.uri.path, "/stores/")',
        action: "block",
        ratelimit: {
          characteristics: ["cf.colo.id", "ip.src"],
          period: 10,
          requestsPerPeriod: 300,
          mitigationTimeout: 10,
        },
      },
    ],
  });
  const purge = new cloudflare.AccountToken("rechop-purge", {
    accountId,
    name: "rechop-purge",
    policies: [
      {
        effect: "allow",
        permissionGroups: [{ id: CACHE_PURGE }],
        resources: zoneId.apply((id) =>
          JSON.stringify({ [`com.cloudflare.api.account.zone.${id}`]: "*" }),
        ),
      },
    ],
  });
  const ci = new cloudflare.ZeroTrustAccessServiceToken("rechop-ci", {
    accountId,
    name: "rechop-ci",
    duration: "8760h",
  });
  const onlyCi = new cloudflare.ZeroTrustAccessPolicy("rechop-ssh-ci", {
    accountId,
    name: "rechop-ssh-ci",
    decision: "non_identity",
    includes: [{ serviceToken: { tokenId: ci.id } }],
  });
  const siteAccesses = SITES.map((site) => {
    const name = `rechop-site-${site.name}`;
    const token = new cloudflare.ZeroTrustAccessServiceToken(name, {
      accountId,
      name,
      duration: "8760h",
    });
    const policy = new cloudflare.ZeroTrustAccessPolicy(`${name}-ssh`, {
      accountId,
      name: `${name}-ssh`,
      decision: "non_identity",
      includes: [{ serviceToken: { tokenId: token.id } }],
    });
    const prefix = site.name.replaceAll("-", "_").toUpperCase();
    return { policy, prefix, token };
  });
  new cloudflare.ZeroTrustAccessApplication("rechop-ssh", {
    accountId,
    name: "rechop-ssh",
    type: "self_hosted",
    domain: `ssh.${domain}`,
    policies: [onlyCi, ...siteAccesses.map(({ policy }) => policy)].map(
      ({ id }, index) => ({ id, precedence: index + 1 }),
    ),
  });
  return {
    TUNNEL_TOKEN: cloudflare.getZeroTrustTunnelCloudflaredTokenOutput({
      accountId,
      tunnelId: tunnel.id,
    }).token,
    EDGE_ZONE_ID: zoneId,
    EDGE_PURGE_TOKEN: purge.value,
    TUNNEL_SERVICE_TOKEN_ID: ci.clientId,
    TUNNEL_SERVICE_TOKEN_SECRET: ci.clientSecret,
    ...Object.fromEntries(
      siteAccesses.flatMap(({ prefix, token }) => [
        [`${prefix}_TUNNEL_SERVICE_TOKEN_ID`, token.clientId],
        [`${prefix}_TUNNEL_SERVICE_TOKEN_SECRET`, token.clientSecret],
      ]),
    ),
  };
}

function merchantZones(
  tunnel: cloudflare.ZeroTrustTunnelCloudflared,
  routes: cloudflare.ZeroTrustTunnelCloudflaredConfig,
) {
  const accountId = process.env.CLOUDFLARE_DEFAULT_ACCOUNT_ID as string;
  for (const { domain, live, merchant, records } of MERCHANT_ZONES) {
    const resource = `rechop-zone-${merchant}`;
    const zone = new cloudflare.Zone(
      resource,
      { account: { id: accountId }, name: domain, type: "full" },
      { protect: true },
    );
    const https = new cloudflare.ZoneSetting(`${resource}-https`, {
      zoneId: zone.id,
      settingId: "always_use_https",
      value: "on",
    });
    const redirect = new cloudflare.Ruleset(`${resource}-redirect`, {
      zoneId: zone.id,
      name: `${resource}-redirect`,
      kind: "zone",
      phase: "http_request_dynamic_redirect",
      rules: [
        {
          ref: "www",
          expression: `http.host eq "www.${domain}"`,
          action: "redirect",
          actionParameters: {
            fromValue: {
              statusCode: 301,
              targetUrl: {
                expression: `concat("https://${domain}", http.request.uri.path)`,
              },
              preserveQueryString: true,
            },
          },
        },
      ],
    });
    for (const { key, ...record } of records) {
      const moved = live && (key === "apex" || key === "www");
      new cloudflare.DnsRecord(
        `${resource}-${key}`,
        {
          ...record,
          zoneId: zone.id,
          content: moved
            ? $interpolate`${tunnel.id}.cfargotunnel.com`
            : record.content,
          proxied: moved,
          ttl: moved ? 1 : 300,
        },
        { dependsOn: [routes, https, redirect] },
      );
    }
  }
}

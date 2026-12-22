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
    return { NEON_PROJECT_ID: neonProject.id, ...tunnel };
  },
});

const CACHE_PURGE = "e17beae8b8cb423a99b1730f21238bed";

function cloudflareTunnel() {
  const accountId = process.env.CLOUDFLARE_DEFAULT_ACCOUNT_ID as string;
  const domain = "rechop.app";
  const { zoneId } = cloudflare.getZoneOutput({ filter: { name: domain } });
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
  new cloudflare.ZeroTrustTunnelCloudflaredConfig(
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
            service: `${sockets}/shop.sock`,
          },
          { hostname: `ssh.${domain}`, service: "ssh://localhost:22" },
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
  const dns = [
    { name: domain, resource: "site" },
    { name: `dashboard.${domain}`, resource: "app" },
    { name: `spice-world.${domain}`, resource: "shop" },
    { name: `ssh.${domain}`, resource: "ssh" },
    { name: `*.${domain}`, resource: "previews" },
  ];
  for (const { name, resource } of dns) {
    new cloudflare.DnsRecord(`rechop-dns-${resource}`, {
      zoneId,
      name,
      type: "CNAME",
      content: $interpolate`${tunnel.id}.cfargotunnel.com`,
      proxied: true,
      ttl: 1,
    });
  }
  new cloudflare.Ruleset("rechop-shop-cache", {
    zoneId,
    name: "rechop-shop-cache",
    kind: "zone",
    phase: "http_request_cache_settings",
    rules: [
      {
        ref: "shop_pages",
        expression: `http.host eq "spice-world.${domain}" and not starts_with(http.request.uri.path, "/api/")`,
        action: "set_cache_settings",
        actionParameters: {
          cache: true,
          edgeTtl: { mode: "bypass_by_default" },
          browserTtl: { mode: "respect_origin" },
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
  new cloudflare.ZeroTrustAccessApplication("rechop-ssh", {
    accountId,
    name: "rechop-ssh",
    type: "self_hosted",
    domain: `ssh.${domain}`,
    policies: [{ id: onlyCi.id, precedence: 1 }],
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
  };
}

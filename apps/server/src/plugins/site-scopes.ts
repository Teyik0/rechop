import type { SITE_SCOPES } from "@rechop/server/lib/scopes";

export type SiteScope = (typeof SITE_SCOPES)[number];
export type SiteDomain = "catalog" | "gallery";

const READS = new Set(["GET", "HEAD"]);

const GRANTS: Record<
  SiteDomain,
  { read: SiteScope[]; write: SiteScope[]; fields?: readonly string[] }
> = {
  catalog: {
    read: ["catalog:read", "catalog:write"],
    write: ["catalog:write"],
  },
  gallery: {
    read: ["gallery:write"],
    write: ["gallery:write"],
    fields: ["gallery"],
  },
};

const touchesOnly = (body: unknown, fields: readonly string[]) =>
  typeof body !== "object" ||
  body === null ||
  Object.keys(body).every((key) =>
    fields.some((field) => key === field || key.startsWith(`${field}.`)),
  );

export const opensDomain = (
  scopes: ReadonlySet<string>,
  domains: readonly SiteDomain[],
  method: string,
  body: unknown,
) => {
  const reads = READS.has(method);
  return domains.some((domain) => {
    const { read, write, fields } = GRANTS[domain];
    return (
      (reads ? read : write).some((scope) => scopes.has(scope)) &&
      (reads || !fields || touchesOnly(body, fields))
    );
  });
};

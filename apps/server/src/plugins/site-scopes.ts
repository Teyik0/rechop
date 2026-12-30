import type { SITE_SCOPES } from "@rechop/server/lib/scopes";

export type SiteScope = (typeof SITE_SCOPES)[number];
export type SiteDomain = "catalog" | "gallery" | "hours";

const READS = new Set(["GET", "HEAD"]);

const GRANTS: Record<
  SiteDomain,
  {
    read: SiteScope[];
    write: SiteScope[];
    fields?: readonly string[];
    kept?: readonly string[];
  }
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
  hours: {
    read: ["hours:write"],
    write: ["hours:write"],
    fields: ["hours", "exceptions"],
    kept: ["hours"],
  },
};

const touchesOnly = (body: unknown, fields: readonly string[]) =>
  typeof body !== "object" ||
  body === null ||
  Object.keys(body).every((key) =>
    fields.some((field) => key === field || key.startsWith(`${field}.`)),
  );

const clears = (body: unknown, fields: readonly string[]) =>
  typeof body === "object" &&
  body !== null &&
  Object.entries(body).some(
    ([key, value]) => value === null && fields.includes(key),
  );

export const opensDomain = (
  scopes: ReadonlySet<string>,
  domains: readonly SiteDomain[],
  method: string,
  body: unknown,
) => {
  const reads = READS.has(method);
  return domains.some((domain) => {
    const { read, write, fields, kept = [] } = GRANTS[domain];
    return (
      (reads ? read : write).some((scope) => scopes.has(scope)) &&
      (reads || ((!fields || touchesOnly(body, fields)) && !clears(body, kept)))
    );
  });
};

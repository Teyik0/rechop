import type { ReactNode } from "react";
import { useLayoutEffect } from "react";

import { OrganizationContext } from "../lib/organization";

let loadedFor: string | undefined;

const isAnother = (slug: string) => {
  if (typeof window === "undefined") {
    return false;
  }
  loadedFor ??= slug;
  return loadedFor !== slug;
};

export function OneOrganization({
  children,
  slug,
}: {
  children: ReactNode;
  slug: string;
}) {
  const another = isAnother(slug);
  useLayoutEffect(() => {
    if (another) {
      window.location.reload();
    }
  }, [another]);
  return another ? null : (
    <OrganizationContext value={slug}>{children}</OrganizationContext>
  );
}

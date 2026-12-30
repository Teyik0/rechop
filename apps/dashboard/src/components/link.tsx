import type { ORGANIZATION_PATH } from "@rechop/server/modules/organizations/constants";
import type {
  LinkProps,
  RouteParamsOf,
  RoutePattern,
  RouteSearch,
} from "@teyik0/furin/link";
import {
  Link as FurinLink,
  useNavigate as useFurinNavigate,
} from "@teyik0/furin/link";
import type { ReactNode } from "react";
import { useMemo } from "react";

import { organizationPage } from "../lib/links";
import { useOrganization } from "../lib/organization";

type Scope = `${typeof ORGANIZATION_PATH}/:org`;

export type OrganizationPage = {
  [Pattern in RoutePattern]: Pattern extends Scope
    ? "/"
    : Pattern extends `${Scope}${infer Page}`
      ? Page
      : never;
}[RoutePattern];

type Scoped<Page extends OrganizationPage> = (Page extends "/"
  ? Scope
  : `${Scope}${Page}`) &
  RoutePattern;

type OwnParams<Page extends OrganizationPage> = Omit<
  NonNullable<RouteParamsOf<Scoped<Page>>>,
  "org"
>;

interface Target<Page extends OrganizationPage> {
  hash?: string;
  search?: RouteSearch<Scoped<Page>>;
  to: Page;
}

type Params<Page extends OrganizationPage> = Page extends `${string}:${string}`
  ? { params: OwnParams<Page> }
  : { params?: undefined };

interface Moves {
  replace?: boolean;
  resetScroll?: boolean;
  shallow?: boolean;
}

type AnyLink = LinkProps<string>;
type AnyTarget = Moves & Pick<AnyLink, "hash" | "params" | "search" | "to">;

export function Link<Page extends OrganizationPage>(
  props: Omit<AnyLink, "hash" | "params" | "search" | "to"> &
    Target<Page> &
    Params<Page>,
): ReactNode;
export function Link({ to, ...props }: AnyLink) {
  const page: string = organizationPage(useOrganization(), to);
  return <FurinLink {...props} to={page} />;
}

export function useNavigate() {
  const organization = useOrganization();
  const navigate = useFurinNavigate();
  return useMemo(() => {
    function open<Page extends OrganizationPage>(
      target: Moves & Target<Page> & Params<Page>,
    ): Promise<void>;
    function open({ to, ...target }: AnyTarget) {
      const page: string = organizationPage(organization, to);
      return navigate({ ...target, to: page });
    }
    return open;
  }, [navigate, organization]);
}

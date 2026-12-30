import { treaty } from "@elysia/eden/treaty2";
import type { api } from "@rechop/server/api";

import type { Contract } from "./admin.gen";
import { DATES } from "./admin.gen";
import type { RouteDates, Unreached } from "./answer";
import { settle as settled } from "./answer";
import { refuseBrowser } from "./server-only";
import { ADMIN_API_URL } from "./sign-in";

export type { Contract, Locale } from "./admin.gen";
export type { Code, Messages, PatchCode, ServerCode } from "./admin-messages";
export { MESSAGES, messageOf } from "./admin-messages";
export type { Unreached } from "./answer";
export type { Language } from "./phrase";
export type {
  RechopSignIn,
  SignInAnswer,
  SignInCode,
  SignInOptions,
  SignInRefusal,
  SignInReturn,
  SiteScope,
  StartedSignIn,
  Tokens,
} from "./sign-in";
export { ADMIN_API_URL, rechopSignIn } from "./sign-in";

export type Route = keyof Contract;
export type Data<Name extends Route> = Contract[Name]["data"];
export type Body<Name extends Route> = Contract[Name]["body"];
export type Query<Name extends Route> = Contract[Name]["query"];

export interface SignInUnavailable {
  code: "SITE_SIGN_IN_UNAVAILABLE";
  detail: string;
  status: 503;
  title: string;
}

export type Problem<Name extends Route = Route> =
  Contract[Name]["refused"] | SignInUnavailable | Unreached;

export type Answer<Name extends Route> =
  { data: Data<Name>; error: null } | { data: null; error: Problem<Name> };

export interface AdminOptions {
  accessToken: string;
  apiUrl?: string;
  fetch?: typeof fetch;
}

export interface RechopAdmin {
  categories: {
    count: () => Promise<Answer<"categoriesCount">>;
    create: (body: Body<"categoryCreate">) => Promise<Answer<"categoryCreate">>;
    delete: (id: string) => Promise<Answer<"categoryDelete">>;
    get: (id: string) => Promise<Answer<"category">>;
    list: (query: Query<"categories">) => Promise<Answer<"categories">>;
    update: (
      id: string,
      version: number,
      body: Body<"categoryUpdate">,
    ) => Promise<Answer<"categoryUpdate">>;
  };
  collections: {
    get: (id: string) => Promise<Answer<"collection">>;
    list: () => Promise<Answer<"collections">>;
  };
  inventories: {
    assembly: (
      variantId: string,
      query?: Query<"assembly">,
    ) => Promise<Answer<"assembly">>;
    facets: (
      query?: Query<"inventoriesFacets">,
    ) => Promise<Answer<"inventoriesFacets">>;
    get: (id: string) => Promise<Answer<"inventory">>;
    levels: (id: string) => Promise<Answer<"inventoryLevels">>;
    list: (query?: Query<"inventories">) => Promise<Answer<"inventories">>;
    products: (
      id: string,
      query?: Query<"inventoryProducts">,
    ) => Promise<Answer<"inventoryProducts">>;
  };
  locales: {
    list: () => Promise<Answer<"locales">>;
  };
  locations: {
    get: (id: string) => Promise<Answer<"location">>;
    list: () => Promise<Answer<"locations">>;
    update: (
      id: string,
      version: number,
      body: Body<"locationUpdate">,
    ) => Promise<Answer<"locationUpdate">>;
  };
  products: {
    bySlug: (
      slug: string,
      query: Query<"productBySlug">,
    ) => Promise<Answer<"productBySlug">>;
    components: (query: Query<"components">) => Promise<Answer<"components">>;
    count: (query?: Query<"productsCount">) => Promise<Answer<"productsCount">>;
    create: (body: Body<"productCreate">) => Promise<Answer<"productCreate">>;
    delete: (id: string) => Promise<Answer<"productDelete">>;
    facets: (
      query: Query<"productsFacets">,
    ) => Promise<Answer<"productsFacets">>;
    get: (id: string, query: Query<"product">) => Promise<Answer<"product">>;
    list: (query: Query<"products">) => Promise<Answer<"products">>;
    picks: (
      productId: string,
      optionId: string,
      query: Query<"picks">,
    ) => Promise<Answer<"picks">>;
    update: (
      id: string,
      version: number,
      body: Body<"productUpdate">,
    ) => Promise<Answer<"productUpdate">>;
    updateMany: (
      body: Body<"productsUpdate">,
    ) => Promise<Answer<"productsUpdate">>;
  };
  stores: {
    get: (storeId: string) => Promise<Answer<"store">>;
    list: () => Promise<Answer<"stores">>;
    update: (
      storeId: string,
      version: number,
      body: Body<"storeUpdate">,
    ) => Promise<Answer<"storeUpdate">>;
  };
}

const datesOf: Partial<Record<Route, RouteDates>> = DATES;

const settle = <Name extends Route>(
  route: Name,
  call: () => Promise<{
    data: Data<Name> | null;
    error: { status: unknown; value: unknown } | null;
    response?: Response;
  }>,
): Promise<Answer<Name>> =>
  settled<Data<Name>, Contract[Name]["refused"] | SignInUnavailable>(
    call,
    datesOf[route],
  );

const at = (version: number) => ({ headers: { "x-version": version } });

export const createRechopAdmin = ({
  accessToken,
  apiUrl = ADMIN_API_URL,
  fetch,
}: AdminOptions): RechopAdmin => {
  refuseBrowser("createRechopAdmin");
  const {
    categories,
    collections,
    inventories,
    locales,
    locations,
    products,
    stores,
  } = treaty<typeof api>(apiUrl, {
    parseDate: false,
    headers: { authorization: `Bearer ${accessToken}` },
    ...(fetch && { fetcher: fetch }),
  });
  return {
    categories: {
      count: () => settle("categoriesCount", () => categories.count.get()),
      create: (body) => settle("categoryCreate", () => categories.post(body)),
      delete: (id) =>
        settle("categoryDelete", () => categories({ id }).delete()),
      get: (id) => settle("category", () => categories({ id }).get()),
      list: (query) => settle("categories", () => categories.get({ query })),
      update: (id, version, body) =>
        settle("categoryUpdate", () =>
          categories({ id }).patch(body, at(version)),
        ),
    },
    collections: {
      get: (id) => settle("collection", () => collections({ id }).get()),
      list: () => settle("collections", () => collections.get()),
    },
    inventories: {
      assembly: (variantId, query = {}) =>
        settle("assembly", () =>
          inventories.assembly({ variantId }).get({ query }),
        ),
      facets: (query = {}) =>
        settle("inventoriesFacets", () => inventories.facets.get({ query })),
      get: (id) => settle("inventory", () => inventories({ id }).get()),
      levels: (id) =>
        settle("inventoryLevels", () => inventories({ id }).levels.get()),
      list: (query = {}) =>
        settle("inventories", () => inventories.get({ query })),
      products: (id, query = {}) =>
        settle("inventoryProducts", () =>
          inventories({ id }).products.get({ query }),
        ),
    },
    locales: {
      list: () => settle("locales", () => locales.get()),
    },
    locations: {
      get: (id) =>
        settle("location", () => locations({ locationId: id }).get()),
      list: () => settle("locations", () => locations.get()),
      update: (id, version, body) =>
        settle("locationUpdate", () =>
          locations({ locationId: id }).patch(body, at(version)),
        ),
    },
    products: {
      bySlug: (slug, query) =>
        settle("productBySlug", () => products.slug({ slug }).get({ query })),
      components: (query) =>
        settle("components", () => products.components.get({ query })),
      count: (query = {}) =>
        settle("productsCount", () => products.count.get({ query })),
      create: (body) => settle("productCreate", () => products.post(body)),
      delete: (id) => settle("productDelete", () => products({ id }).delete()),
      facets: (query) =>
        settle("productsFacets", () => products.facets.get({ query })),
      get: (id, query) =>
        settle("product", () => products({ id }).get({ query })),
      list: (query) => settle("products", () => products.get({ query })),
      picks: (productId, optionId, query) =>
        settle("picks", () =>
          products({ id: productId }).picks({ optionId }).get({ query }),
        ),
      update: (id, version, body) =>
        settle("productUpdate", () =>
          products({ id }).patch(body, at(version)),
        ),
      updateMany: (body) =>
        settle("productsUpdate", () => products.bulk.patch(body)),
    },
    stores: {
      get: (storeId) => settle("store", () => stores({ storeId }).get()),
      list: () => settle("stores", () => stores.get()),
      update: (storeId, version, body) =>
        settle("storeUpdate", () =>
          stores({ storeId }).patch(body, at(version)),
        ),
    },
  };
};

import { treaty } from "@elysia/eden/treaty2";
import type { api } from "@rechop/server/api";

import type { RouteDates, Unreached } from "./answer";
import { settle as settled } from "./answer";
import type { Contract } from "./contract.gen";
import { DATES } from "./contract.gen";

export type Route = keyof Contract;
export type Data<Name extends Route> = Contract[Name]["data"];
export type Body<Name extends Route> = Contract[Name]["body"];
export type Query<Name extends Route> = Contract[Name]["query"];

export type { Unreached } from "./answer";

export type Problem<Name extends Route = Route> =
  Contract[Name]["refused"] | Unreached;

export type Answer<Name extends Route> =
  { data: Data<Name>; error: null } | { data: null; error: Problem<Name> };

export interface ClientOptions {
  apiUrl?: string;
  fetch?: typeof fetch;
  storeId: string;
  token?: () => string | null | undefined;
}

export interface Client {
  account: {
    get: () => Promise<Answer<"account">>;
    sendCode: (
      body: Body<"accountCode">,
      query?: Query<"accountCode">,
    ) => Promise<Answer<"accountCode">>;
    signIn: (body: Body<"accountSession">) => Promise<Answer<"accountSession">>;
    startGoogle: (
      body: Body<"accountGoogle">,
      query?: Query<"accountGoogle">,
    ) => Promise<Answer<"accountGoogle">>;
    unlinkGoogle: () => Promise<Answer<"accountGoogleUnlinked">>;
    update: (
      body: Body<"accountUpdate">,
      token?: string | null,
    ) => Promise<Answer<"accountUpdate">>;
    orders: (
      query?: Query<"accountOrders">,
    ) => Promise<Answer<"accountOrders">>;
    sessions: () => Promise<Answer<"accountSessions">>;
    closeSession: (
      id: string,
      token?: string | null,
    ) => Promise<Answer<"accountSessionClosed">>;
    export: () => Promise<Answer<"accountExport">>;
    delete: (
      body: Body<"accountDeletion">,
    ) => Promise<Answer<"accountDeletion">>;
  };
  addresses: {
    suggest: (
      body: Body<"addressSuggestions">,
    ) => Promise<Answer<"addressSuggestions">>;
    read: (body: Body<"addressRead">) => Promise<Answer<"addressRead">>;
  };
  categories: {
    list: (query: Query<"categories">) => Promise<Answer<"categories">>;
    count: () => Promise<Answer<"categoriesCount">>;
    get: (id: string, query: Query<"category">) => Promise<Answer<"category">>;
  };
  checkout: (
    body: Body<"checkout">,
    query: Query<"checkout">,
    token?: string | null,
  ) => Promise<Answer<"checkout">>;
  gallery: (query: Query<"gallery">) => Promise<Answer<"gallery">>;
  legal: (query: Query<"legal">) => Promise<Answer<"legal">>;
  locations: () => Promise<Answer<"locations">>;
  products: {
    list: (query: Query<"products">) => Promise<Answer<"products">>;
    count: () => Promise<Answer<"productsCount">>;
    get: (id: string, query: Query<"product">) => Promise<Answer<"product">>;
    bySlug: (
      slug: string,
      query: Query<"productBySlug">,
    ) => Promise<Answer<"productBySlug">>;
    picks: (
      productId: string,
      optionId: string,
      query: Query<"picks">,
    ) => Promise<Answer<"picks">>;
  };
  quote: (
    body: Body<"quote">,
    query: Query<"quote">,
  ) => Promise<Answer<"quote">>;
  settle: (body: Body<"settle">) => Promise<Answer<"settle">>;
  store: () => Promise<Answer<"profile">>;
  storeId: string;
  withdraw: (
    body: Body<"withdraw">,
    query: Query<"withdraw">,
  ) => Promise<Answer<"withdraw">>;
}

export const API_URL = "https://api.rechop.app";

const datesOf: Partial<Record<Route, RouteDates>> = DATES;

const settle = <Name extends Route>(
  route: Name,
  call: () => Promise<{
    data: Data<Name> | null;
    error: { status: unknown; value: unknown } | null;
    response?: Response;
  }>,
): Promise<Answer<Name>> =>
  settled<Data<Name>, Contract[Name]["refused"]>(call, datesOf[route]);

export const createClient = ({
  storeId,
  apiUrl = API_URL,
  fetch,
  token,
}: ClientOptions): Client => {
  const store = treaty<typeof api>(apiUrl, {
    parseDate: false,
    ...(fetch && { fetcher: fetch }),
  }).stores({ storeId });
  const signed = (held = token?.()) => ({
    headers: held ? { authorization: `Bearer ${held}` } : {},
  });
  return {
    storeId,
    account: {
      get: () => settle("account", () => store.account.get(signed())),
      sendCode: (body, query = {}) =>
        settle("accountCode", () => store.account.codes.post(body, { query })),
      signIn: (body) =>
        settle("accountSession", () => store.account.sessions.post(body)),
      startGoogle: (body, query = {}) =>
        settle("accountGoogle", () =>
          store.account.google.post(body, { query }),
        ),
      unlinkGoogle: () =>
        settle("accountGoogleUnlinked", () =>
          store.account.google.delete(undefined, signed()),
        ),
      update: (body, held) =>
        settle("accountUpdate", () => store.account.patch(body, signed(held))),
      orders: (query = {}) =>
        settle("accountOrders", () => store.orders.get({ ...signed(), query })),
      sessions: () =>
        settle("accountSessions", () => store.account.sessions.get(signed())),
      closeSession: (id, held) =>
        settle("accountSessionClosed", () =>
          store.account.sessions({ id }).delete(undefined, signed(held)),
        ),
      export: () =>
        settle("accountExport", () => store.account.export.get(signed())),
      delete: (body) =>
        settle("accountDeletion", () =>
          store.account.deletion.post(body, signed()),
        ),
    },
    addresses: {
      suggest: (body) =>
        settle("addressSuggestions", () =>
          store.addresses.suggestions.post(body, signed()),
        ),
      read: (body) =>
        settle("addressRead", () => store.addresses.read.post(body, signed())),
    },
    store: () => settle("profile", () => store.profile.get()),
    locations: () => settle("locations", () => store.locations.get()),
    gallery: (query) => settle("gallery", () => store.gallery.get({ query })),
    legal: (query) => settle("legal", () => store.legal.get({ query })),
    products: {
      list: (query) => settle("products", () => store.products.get({ query })),
      count: () => settle("productsCount", () => store.products.count.get()),
      get: (id, query) =>
        settle("product", () => store.products({ id }).get({ query })),
      bySlug: (slug, query) =>
        settle("productBySlug", () =>
          store.products.slug({ slug }).get({ query }),
        ),
      picks: (productId, optionId, query) =>
        settle("picks", () =>
          store.products({ id: productId }).picks({ optionId }).get({ query }),
        ),
    },
    categories: {
      list: (query) =>
        settle("categories", () => store.categories.get({ query })),
      count: () =>
        settle("categoriesCount", () => store.categories.count.get()),
      get: (id, query) =>
        settle("category", () => store.categories({ id }).get({ query })),
    },
    quote: (body, query) =>
      settle("quote", () =>
        store.cart.quote.post(body, { ...signed(), query }),
      ),
    checkout: (body, query, held) =>
      settle("checkout", () =>
        store.checkout.post(body, { ...signed(held), query }),
      ),
    settle: (body) => settle("settle", () => store.checkout.return.post(body)),
    withdraw: (body, query) =>
      settle("withdraw", () => store.withdrawals.post(body, { query })),
  };
};

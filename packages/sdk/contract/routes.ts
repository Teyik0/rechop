import type { Treaty } from "@elysia/eden";
import type { api } from "@rechop/server/api";

type Store = ReturnType<Treaty.Create<typeof api>["stores"]>;

type Call = (...args: never[]) => Promise<{ data: unknown; error: unknown }>;

type Settled<Route extends Call> = Awaited<ReturnType<Route>>;

type QueryOf<Options> =
  NonNullable<Options> extends { query?: infer Query }
    ? NonNullable<Query>
    : never;

interface Read<Route extends Call> {
  body: never;
  data: NonNullable<Settled<Route>["data"]>;
  query: QueryOf<Parameters<Route>[0]>;
  refused: Settled<Route>["error"] extends infer Refused
    ? Refused extends { value: infer Value }
      ? Value
      : never
    : never;
}

interface Write<Route extends Call> extends Omit<
  Read<Route>,
  "body" | "query"
> {
  body: Parameters<Route>[0];
  query: QueryOf<Parameters<Route>[1]>;
}

type Account = Store["account"];

export interface Routes {
  account: Read<Account["get"]>;
  accountCode: Write<Account["codes"]["post"]>;
  accountDeletion: Write<Account["deletion"]["post"]>;
  accountExport: Read<Account["export"]["get"]>;
  accountGoogle: Write<Account["google"]["post"]>;
  accountGoogleUnlinked: Read<Account["google"]["delete"]>;
  accountOrders: Read<Store["orders"]["get"]>;
  accountSession: Write<Account["sessions"]["post"]>;
  accountSessionClosed: Read<ReturnType<Account["sessions"]>["delete"]>;
  accountSessions: Read<Account["sessions"]["get"]>;
  accountUpdate: Write<Account["patch"]>;
  addressRead: Write<Store["addresses"]["read"]["post"]>;
  addressSuggestions: Write<Store["addresses"]["suggestions"]["post"]>;
  categories: Read<Store["categories"]["get"]>;
  categoriesCount: Read<Store["categories"]["count"]["get"]>;
  category: Read<ReturnType<Store["categories"]>["get"]>;
  checkout: Write<Store["checkout"]["post"]>;
  gallery: Read<Store["gallery"]["get"]>;
  legal: Read<Store["legal"]["get"]>;
  locations: Read<Store["locations"]["get"]>;
  picks: Read<ReturnType<ReturnType<Store["products"]>["picks"]>["get"]>;
  product: Read<ReturnType<Store["products"]>["get"]>;
  productBySlug: Read<ReturnType<Store["products"]["slug"]>["get"]>;
  products: Read<Store["products"]["get"]>;
  productsCount: Read<Store["products"]["count"]["get"]>;
  profile: Read<Store["profile"]["get"]>;
  quote: Write<Store["cart"]["quote"]["post"]>;
  settle: Write<Store["checkout"]["return"]["post"]>;
  withdraw: Write<Store["withdrawals"]["post"]>;
}

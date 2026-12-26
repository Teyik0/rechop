import createClient from "openapi-fetch";

import type { operations, paths } from "./rechop.d";

const storeId: string | undefined = import.meta.env.VITE_RECHOP_STORE_ID;
if (!storeId) {
  throw new Error(
    "Set VITE_RECHOP_STORE_ID in .env to the id of your store (list_stores in the Rechop MCP).",
  );
}

export const STORE_ID: string = storeId;

export const API_URL: string =
  import.meta.env.VITE_RECHOP_API_URL || "https://api.rechop.app";

export const rechop = createClient<paths>({ baseUrl: API_URL });

type Answer<
  Operation extends keyof operations,
  Status extends keyof operations[Operation]["responses"],
> = operations[Operation]["responses"][Status] extends {
  content: { "application/json": infer Body };
}
  ? Body
  : never;

type Sent<Operation extends keyof operations> =
  operations[Operation]["requestBody"] extends {
    content: { "application/json": infer Body };
  }
    ? Body
    : never;

export type Problem =
  operations["get_shop"]["responses"]["default"]["content"]["application/problem+json"];
export type Store = Answer<"get_shop", 200>;
export type Locale = Store["locales"][number]["code"];
export type Country = Store["shipping"][number]["country"];
export type Currency = Store["currency"];
export type ListedProduct = Answer<"list_products", 200>[number];
export type Product = Answer<"get_product_by_slug", 200>;
export type Single = Extract<Product, { kind: "SINGLE" }>;
export type Pack = Omit<
  Extract<Product, { kind: "BUNDLE" }>,
  "category" | "categoryId"
>;
export type Pickable = Answer<"list_option_picks", 200>["picks"][number];
export type Legal = Answer<"get_legal", 200>;
export type Quote = Answer<"quote_cart", 200>;
export type QuoteBody = Sent<"quote_cart">;
export type CartItem = QuoteBody["items"][number];
export type CheckoutBody = Sent<"checkout_cart">;
export type Address = Extract<
  NonNullable<CheckoutBody["delivery"]>,
  { method: "HOME" }
>["address"];
export type Place = Quote["pickupLocations"][number];
export type Declared = Answer<"declare_withdrawal", 201>;

export const NETWORK_ERROR: Problem = {
  code: "NETWORK_ERROR",
  status: 0,
  title: "Network error",
};

export const reach = async <T>(
  call: () => Promise<T>,
): Promise<T | { data: undefined; error: Problem }> => {
  try {
    return await call();
  } catch {
    return { data: undefined, error: NETWORK_ERROR };
  }
};

export const extraOf = (problem: Problem, key: string): unknown =>
  (problem as Record<string, unknown>)[key];

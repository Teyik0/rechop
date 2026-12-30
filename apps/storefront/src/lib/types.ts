import type { Body, Data, openState } from "@rechop/sdk";

export type Store = Data<"profile">;
export type Location = Data<"locations">[number];
export type Exception = Location["exceptions"][number];
export type Range = Exception["ranges"][number];
export type Place = Parameters<typeof openState>[0];
export type Product = Data<"productBySlug">;
export type SingleProduct = Extract<Product, { kind: "SINGLE" }>;
export type ListedProduct = Data<"products">[number];
export type StockState = ListedProduct["stockState"];
export type Quote = Data<"quote">;
export type Order = Data<"accountOrders">[number];
export type FulfillmentStatus = Order["fulfillments"][number]["status"];
export type DeliveryAddress = NonNullable<
  Extract<Order["delivery"], { method: "HOME" }>["address"]
>;
export type CheckoutBody = Body<"checkout">;
export type Declared = Data<"withdraw">;
export type Legal = Data<"legal">;
export type Seller = NonNullable<Legal["seller"]>;
export type PublicText = NonNullable<Legal["terms"]>;

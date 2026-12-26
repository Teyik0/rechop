import type { Cart } from "./cart";
import { createCart } from "./cart";
import type { Client, ClientOptions } from "./client";
import { createClient } from "./client";

export interface Rechop extends Client {
  cart: Cart;
}

export type RechopOptions = ClientOptions;

export const createRechop = (options: RechopOptions): Rechop => {
  const client = createClient(options);
  return { ...client, cart: createCart(client) };
};

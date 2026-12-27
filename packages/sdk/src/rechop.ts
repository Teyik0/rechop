import type { Account, SessionOption } from "./account";
import { createAccount, sessionStoreOf } from "./account";
import type { Cart } from "./cart";
import { createCart } from "./cart";
import type { Client, ClientOptions } from "./client";
import { createClient } from "./client";

export interface Rechop extends Omit<Client, "account" | "addresses"> {
  account: Account;
  cart: Cart;
}

export interface RechopOptions extends Omit<ClientOptions, "token"> {
  session?: SessionOption;
}

export const createRechop = ({
  session,
  ...options
}: RechopOptions): Rechop => {
  const store = sessionStoreOf(options.storeId, session);
  const client = createClient({ ...options, token: store.get });
  const { account: _account, addresses: _addresses, ...routes } = client;
  return {
    ...routes,
    account: createAccount(client, store),
    cart: createCart(client),
  };
};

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
  const signed = createClient({ ...options, token: store.get });
  const { account, lost } = createAccount(signed, store);
  const client: Client = {
    ...signed,
    quote: async (body, query) => {
      const sent = store.get();
      const answer = await signed.quote(body, query);
      return lost(answer.error, sent)
        ? await signed.quote(body, query)
        : answer;
    },
    checkout: async (body, query) => {
      const sent = store.get();
      const answer = await signed.checkout(body, query);
      lost(answer.error, sent);
      return answer;
    },
  };
  const { account: _account, addresses: _addresses, ...routes } = client;
  return { ...routes, account, cart: createCart(client) };
};

import { treaty } from "@elysia/eden";
import { cartRouter } from "@rechop/server/modules/carts";
import { customerAccountRouter } from "@rechop/server/modules/customer-accounts";
import type { CodePurpose } from "@rechop/server/modules/customer-accounts/constants";
import { storeOrdersRouter } from "@rechop/server/modules/orders";

import { lastEmailTo } from "./auth-services";
import { expectDefined, randomLowerString } from "./helper";

export const PASSWORD = "a long passphrase nobody leaked";

export const customerEmail = () =>
  `customer-${randomLowerString(14)}@example.com`;

const SENT_CODE = /^(?<head>\d{3}) (?<tail>\d{3})/u;

export const codeSentTo = (typed: string) => {
  const sent = lastEmailTo(typed.toLowerCase());
  expectDefined(sent);
  const digits = SENT_CODE.exec(sent.subject)?.groups;
  expectDefined(digits);
  return { sent, value: `${digits.head}${digits.tail}` };
};

export const wrong = (value: string) =>
  String((Number(value) + 1) % 1_000_000).padStart(6, "0");

export const visitorOn = (
  origin: string | null,
  storeId: string,
  extra: Record<string, string> = {},
) => {
  let token: string | undefined;
  const headers = () => ({
    ...(origin && { origin }),
    ...(token && { authorization: `Bearer ${token}` }),
    ...extra,
  });
  const { account, addresses } = treaty(customerAccountRouter, {
    headers,
  }).stores({ storeId });
  const { cart, checkout } = treaty(cartRouter, { headers }).stores({
    storeId,
  });
  const { orders } = treaty(storeOrdersRouter, { headers }).stores({ storeId });
  const askCode = async (email: string, purpose?: CodePurpose) => {
    const { data, error } = await account.codes.post({ email, purpose });
    if (error) {
      throw new Error(JSON.stringify(error.value));
    }
    expectDefined(data);
    return { id: data.id, value: codeSentTo(email).value };
  };
  const signUp = async ({
    email = customerEmail(),
    name = "Camille Durand",
    password = PASSWORD,
  }: { email?: string; name?: string; password?: string } = {}) => {
    const code = await askCode(email, "password");
    const { data, error } = await account.sessions.post({
      email,
      code,
      password,
      name,
    });
    if (error) {
      throw new Error(JSON.stringify(error.value));
    }
    expectDefined(data);
    ({ token } = data);
    return { ...data, email, password };
  };
  const enterByCode = async (email = customerEmail()) => {
    const code = await askCode(email);
    const { data, error } = await account.sessions.post({ email, code });
    if (error) {
      throw new Error(JSON.stringify(error.value));
    }
    expectDefined(data);
    ({ token } = data);
    return { ...data, email };
  };
  return {
    account,
    addresses,
    askCode,
    cart,
    checkout,
    enterByCode,
    orders,
    signUp,
    carry: (next?: string) => {
      token = next;
    },
  };
};

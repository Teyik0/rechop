import { visitorOn } from "./customers";
import type { TestDatabase } from "./db-manager";
import { BUYER_NAME, buyerEmail, shopOrigin, shopperAt } from "./helper";

export const signInShopper = async ({
  buyer = crypto.randomUUID(),
  origin = shopOrigin,
  proxyHeaders = {},
  storeId,
}: {
  buyer?: string;
  origin?: string;
  proxyHeaders?: Record<string, string>;
  storeId: string;
}) => {
  const visitor = visitorOn(origin, storeId);
  const email = buyerEmail(buyer);
  const { customer, token } = await visitor.enterByCode(email);
  const { error } = await visitor.account.patch({ name: BUYER_NAME });
  if (error) {
    throw new Error(JSON.stringify(error.value));
  }
  const headers = { ...proxyHeaders, authorization: `Bearer ${token}`, origin };
  return {
    account: visitor.account,
    askCode: visitor.askCode,
    buyer,
    customerId: customer.id,
    email,
    headers,
    token,
    ...(await shopperAt(headers, storeId)),
  };
};

export const shopperHeaders = async (
  origin = shopOrigin,
  storeId?: string,
  buyer?: string,
) => {
  const { spiceWorldStoreId } = await import("../setup");
  const { headers } = await signInShopper({
    buyer,
    origin,
    storeId: storeId ?? spiceWorldStoreId,
  });
  return headers;
};

export const createShopper = async (_testDb?: TestDatabase) => {
  const { spiceWorldStoreId } = await import("../setup");
  const buyer = crypto.randomUUID();
  const shopAt = (origin: string, storeId: string) =>
    signInShopper({ buyer, origin, storeId });
  return { ...(await shopAt(shopOrigin, spiceWorldStoreId)), shopAt };
};

export type Shopper = Awaited<ReturnType<typeof createShopper>>;

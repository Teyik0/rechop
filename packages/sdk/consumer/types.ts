import type {
  Customer,
  Data,
  LegalBlock,
  Messages,
  SessionStore,
} from "@rechop/sdk";
import {
  createRechop,
  hasPostalCode,
  INLINE_PICKS,
  legalBlocks,
  localNow,
  messageOf,
  MESSAGES,
  openState,
  postalCodePattern,
  SKIP_MAX,
  TAKE_MAX,
  WEEKDAYS,
  weekLines,
} from "@rechop/sdk";

const rechop = createRechop({
  storeId: "00000000-0000-7000-8000-0000000000d6",
});

export const refusals = async (): Promise<Date | string | undefined> => {
  const { data, error } = await rechop.checkout(
    {
      termsId: "terms",
      returnUrl: "https://shop.example/thanks",
      cancelUrl: "https://shop.example/cart",
      withdrawalUrl: "https://shop.example/withdrawal",
    },
    { locale: "fr" },
  );
  if (data) {
    return data.checkoutUrl ?? undefined;
  }
  if (error.status === 409 && error.code === "PICKUP_TIME_GONE") {
    return error.times[0];
  }
  if (error.status === 409 && error.code === "TERMS_CHANGED") {
    return error.termsId;
  }
  // @ts-expect-error a code the API never sends
  if (error.status === 409 && error.code === "PICKUP_TIME_GON") {
    return;
  }
  return messageOf(error, "fr");
};

export const dates = async (): Promise<number | undefined> => {
  const { data } = await rechop.quote(
    { items: [] },
    { locale: "fr", delivery: "PICKUP", locationId: "x" },
  );
  const first: Date | undefined = data?.pickup?.times[0];
  const closed: string | undefined = data?.pickup?.exceptions[0]?.startsOn;
  return first?.getTime() ?? closed?.length;
};

// @ts-expect-error a locale the API does not serve
export const typo = () => rechop.products.list({ locale: "xx" });

export const counted = () => rechop.products.count();

// @ts-expect-error every code needs a phrase
export const partial: Messages = { PRICE_CHANGED: "Le prix a changé." };

export const english: string = MESSAGES.en.PICKUP_TIME_GONE;

const kept: SessionStore = { get: () => null, set: () => undefined };
const signedIn = createRechop({ storeId: rechop.storeId, session: kept });

export const entered = async (): Promise<Customer | Date | string> => {
  const { data, error } = await signedIn.account.signIn({
    email: "camille@example.com",
    password: "a long passphrase",
  });
  if (data) {
    return data.customer;
  }
  if (error.status === 429 && error.code === "SIGN_IN_LIMIT_REACHED") {
    return error.resetAt;
  }
  // @ts-expect-error a password and a code are two ways to sign in, never one call
  await signedIn.account.signIn({ email: "camille@example.com" });
  return messageOf(error, "fr");
};

export const lastOrder = async (): Promise<Date | undefined> => {
  const { data } = await signedIn.account.orders({ take: 1 });
  return data?.[0]?.createdAt;
};

// @ts-expect-error the token never leaves the session store
export const leaked = () => signedIn.account.get().token;

export const shopMcp = async (): Promise<string | null> => {
  const { data } = await rechop.store();
  return data ? data.mcpUrl : null;
};

export const opensAt = (
  place: Data<"locations">[number],
  now: Date,
): string | undefined => {
  const state = openState(place, now);
  if (state.open) {
    return state.closes;
  }
  const today = localNow(place.hours.timeZone, now).date;
  return state.next ? `${today} ${state.next.on} ${state.next.at}` : undefined;
};

export const week = (place: Data<"locations">[number]): string[] =>
  weekLines(place.hours.week).map(
    ({ from, to, ranges }) =>
      `${WEEKDAYS.indexOf(from)}-${WEEKDAYS.indexOf(to)}: ${ranges.length}`,
  );

export const headings = (text: string): LegalBlock[] =>
  legalBlocks(text).filter(({ kind }) => kind === "heading");

export const postalCode = (country: string): string | undefined =>
  hasPostalCode(country) ? postalCodePattern(country) : undefined;

export const pages: [number, number, number] = [
  TAKE_MAX,
  SKIP_MAX,
  INLINE_PICKS,
];

export const frozen = () => {
  // @ts-expect-error the weekdays are read-only
  WEEKDAYS.push("mon");
};

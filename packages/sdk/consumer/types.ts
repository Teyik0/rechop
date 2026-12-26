import type { Messages } from "@rechop/sdk";
import { createRechop, messageOf, MESSAGES } from "@rechop/sdk";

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

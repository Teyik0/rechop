import type { Country } from "@rechop/sdk";
import { createCheckout, createRechop, messageOf } from "@rechop/sdk";

declare const show: (...values: unknown[]) => void;
declare const offerRetry: (again: () => void) => void;
declare const email: string;
declare const name: string;
declare const typed: {
  line1: string;
  line2?: string;
  postalCode: string;
  city: string;
};

const rechop = createRechop({ storeId: "your-store-id" });
const locale = "en";

// #region create
const [store, legal] = await Promise.all([
  rechop.store(),
  rechop.legal({ locale }),
]);
if (!(store.data && legal.data)) {
  throw new Error(messageOf(store.error ?? legal.error ?? undefined, locale));
}
const checkout = createCheckout(rechop, {
  locale,
  store: store.data,
  termsId: legal.data.terms?.id ?? null, // the terms shown beside the box
  pages: { thanks: "/thanks", cart: "/cart", withdrawal: "/withdrawal" },
});
const stop = checkout.start(); // prices the cart, again at each change
checkout.subscribe(() => show(checkout.get()));
// #endregion

// #region choose
const countries: Country[] = checkout.get().countries; // where the store ships
checkout.ship(countries[0]); // delivery, priced in that country
checkout.collect(); // or pickup, at the first place open
checkout.collect("location-id"); // or at that place
const times = checkout.get().quote?.pickup?.times ?? [];
checkout.pickTime(times[2]); // the first time is chosen until then
checkout.accept(true); // the box of the terms
// #endregion

// #region state
const state = checkout.get();
show(
  state.quote, // the lines and the total, with shipping
  state.pending, // a price is being asked
  state.ready, // the pay button can be enabled
  state.refusal?.message, // what the server or the SDK refused, in words
  state.failed?.message, // the last price could not be asked
  state.confirming, // the address is doubtful: the next order sends it as typed
  state.leaving, // on the way to Stripe
  state.method, // "HOME" or "PICKUP"
  state.country,
  state.locationId,
  state.at, // the pickup time
  state.termsId, // changes when the terms changed, and unticks the box
);
// #endregion

// #region order
await checkout.order({
  email,
  name,
  address: { name, ...typed }, // the country is the one priced
});
// #endregion

// #region thanks
const sessionId = new URL(window.location.href).searchParams.get("session_id");
const settleOrder = async (id: string) => {
  const { data, error } = await rechop.settle({ sessionId: id });
  if (data) {
    rechop.cart.close(data); // only once paid, and only for the order of this browser
    show(data.orderNumber, data.status, data.deliveryMethod, data.pickupAt);
  } else {
    show(messageOf(error, locale)); // the payment may have gone through
    offerRetry(() => settleOrder(id)); // a button that reads it again
  }
};
if (sessionId) {
  await settleOrder(sessionId);
}
// #endregion

// #region options
createCheckout(rechop, {
  locale,
  store: store.data,
  termsId: legal.data.terms?.id ?? null,
  pages: { thanks: "/thanks", cart: "/cart", withdrawal: "/withdrawal" },
  country: "BE", // the first price, before the customer chooses
  messages: { CART_EMPTY: "Nothing in your basket yet." }, // your own sentences
  redirect: (url) => window.location.replace(url), // instead of location.assign
});
stop();
// #endregion

// #region withdraw
const { data: withdrawn, error } = await rechop.withdraw(
  { orderNumber: 1042, email, name },
  { locale },
);
show(error ? messageOf(error, locale) : withdrawn.receipt); // "SENDING", "SENT_BEFORE" or "HELD"
// #endregion

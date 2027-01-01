import type { CheckoutState } from "@rechop/sdk";
import { createCheckout, messageOf } from "@rechop/sdk";

import { element, locale, rechop } from "./rechop";

const money = (cents: number, currency: string) =>
  new Intl.NumberFormat(locale, { style: "currency", currency }).format(
    cents / 100,
  );

// The products, each with a button that adds its first variant in stock.
const { data: products, error } = await rechop.products.list({
  locale,
  kind: "SINGLE",
  take: 12,
});
if (error) {
  element("products").textContent = messageOf(error, locale);
}
for (const product of products ?? []) {
  const add = document.createElement("button");
  add.type = "button";
  add.textContent = `Add ${product.name}`;
  add.disabled = product.stockState === "out";
  add.addEventListener("click", async () => {
    const { data, error: unread } = await rechop.products.get(product.id, {
      locale,
    });
    const variant = data?.variants.find(
      ({ stockState }) => stockState !== "out",
    );
    if (unread || !variant) {
      element("added").textContent = messageOf(unread ?? undefined, locale);
      return;
    }
    // "added", "full", or "unsaved" when the browser keeps nothing
    element("added").textContent = rechop.cart.add({
      variantId: variant.id,
      quantity: 1,
    });
  });
  element("products").append(add);
}

// The terms the box accepts, read again when the server says they changed.
// The box stays off until the text of the checkout's termsId is on the page.
let latest: CheckoutState | undefined;
let shownTerms: string | null | undefined;
let askedTerms: string | null | undefined;
const showTerms = async (termsId: string | null) => {
  if (termsId === shownTerms || termsId === askedTerms) {
    return;
  }
  askedTerms = termsId;
  const { data } = await rechop.legal({ locale });
  if (askedTerms !== termsId) {
    return; // newer terms were asked for meanwhile
  }
  askedTerms = undefined;
  if (data && (data.terms?.id ?? null) === termsId) {
    shownTerms = termsId;
    element("terms").textContent = data.terms?.text ?? "";
  } else {
    // The browser keeps a read for a minute: read again until the new terms come.
    element("terms").textContent =
      "The terms just changed: they show here in a moment.";
    setTimeout(() => {
      if (latest?.termsId === termsId) {
        showTerms(termsId);
      }
    }, 15_000);
  }
  if (latest) {
    render(latest);
  }
};

// Everything the page shows comes from the state of the checkout.
const render = (state: CheckoutState) => {
  latest = state;
  const { quote } = state;
  const termsShown = state.termsId === shownTerms;
  const currency = quote?.currency ?? "EUR";
  element("lines").textContent = (quote?.lines ?? [])
    .map(({ productName, quantity, totalPrice, issue, perishable }) =>
      [
        `${productName} × ${quantity}  ${money(totalPrice, currency)}`,
        // A line with an issue cannot be ordered as it is.
        issue && messageOf({ code: issue }, locale),
        // The law gives no right to withdraw from what spoils quickly.
        perishable && "cannot be returned",
      ]
        .filter(Boolean)
        .join(" · "),
    )
    .join("\n");
  element("delivery").textContent =
    state.method === "PICKUP"
      ? `Pickup at ${quote?.pickup?.name ?? ""}, ${state.at?.toLocaleString(locale) ?? ""}`
      : `Delivery within ${quote?.shipping?.maxDays ?? ""} days`;
  element("total").textContent = quote
    ? money(quote.totalAmount, currency)
    : "";
  // Why Pay is disabled, or why the last order was refused.
  element("alert").textContent =
    state.refusal?.message ?? state.failed?.message ?? quote?.blockedBy ?? "";
  const accepted = element<HTMLInputElement>("accepted");
  accepted.checked = state.accepted;
  accepted.disabled = !termsShown;
  const pay = element<HTMLButtonElement>("pay");
  pay.disabled = !(state.ready && termsShown);
  pay.textContent = state.confirming ? "Send the address as typed" : "Pay";
  showTerms(state.termsId);
};

const [store, legal] = await Promise.all([
  rechop.store(),
  rechop.legal({ locale }),
]);
if (store.data && legal.data) {
  const checkout = createCheckout(rechop, {
    locale,
    store: store.data,
    termsId: legal.data.terms?.id ?? null,
    pages: { thanks: "/thanks", cart: "/", withdrawal: "/withdrawal" },
  });
  checkout.subscribe(() => render(checkout.get()));
  checkout.start();
  render(checkout.get());
  element("accepted").addEventListener("change", (event) =>
    checkout.accept((event.target as HTMLInputElement).checked),
  );
  element("buyer").addEventListener("submit", (event) => {
    event.preventDefault();
    const typed = new FormData(event.target as HTMLFormElement);
    const text = (name: string) => String(typed.get(name) ?? "");
    // Sends the order, then leaves for Stripe's payment page.
    checkout.order({
      email: text("email"),
      name: text("name"),
      address: {
        name: text("name"),
        line1: text("line1"),
        postalCode: text("postalCode"),
        city: text("city"),
      },
    });
  });
} else {
  element("alert").textContent = messageOf(
    store.error ?? legal.error ?? undefined,
    locale,
  );
}

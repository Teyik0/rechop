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
  element("alert").textContent = messageOf(error, locale);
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

// The terms the box accepts: read again when the server says they changed.
let shownTerms: string | null = null;
const showTerms = async (termsId: string | null) => {
  if (termsId === shownTerms) {
    return;
  }
  shownTerms = termsId;
  const { data } = await rechop.legal({ locale });
  element("terms").textContent = data?.terms?.text ?? "";
};

// Everything the page shows comes from the state of the checkout.
const render = (state: CheckoutState) => {
  const { quote } = state;
  const currency = quote?.currency ?? "EUR";
  element("lines").textContent = (quote?.lines ?? [])
    .map(
      ({ productName, quantity, totalPrice }) =>
        `${productName} × ${quantity}  ${money(totalPrice, currency)}`,
    )
    .join("\n");
  element("delivery").textContent =
    state.method === "PICKUP"
      ? `Pickup at ${quote?.pickup?.name ?? ""}, ${state.at?.toLocaleString(locale) ?? ""}`
      : `Delivery within ${quote?.shipping?.maxDays ?? ""} days`;
  element("total").textContent = quote
    ? money(quote.totalAmount, currency)
    : "";
  element("alert").textContent =
    state.refusal?.message ?? state.failed?.message ?? "";
  element<HTMLInputElement>("accepted").checked = state.accepted;
  const pay = element<HTMLButtonElement>("pay");
  pay.disabled = !state.ready;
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

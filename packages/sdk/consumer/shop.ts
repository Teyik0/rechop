import type { CheckoutState } from "@rechop/sdk";
import { createCheckout, createRechop, messageOf } from "@rechop/sdk";

declare const RECHOP_STORE_ID: string;
declare const RECHOP_API_URL: string;

const locale = "fr";
const rechop = createRechop({
  storeId: RECHOP_STORE_ID,
  apiUrl: RECHOP_API_URL,
});

const byId = <Element extends HTMLElement>(id: string) => {
  const found = document.querySelector(`#${id}`);
  if (!found) {
    throw new Error(`#${id} is missing`);
  }
  return found as Element;
};

const money = (cents: number, currency: string) =>
  new Intl.NumberFormat(locale, { style: "currency", currency }).format(
    cents / 100,
  );

const TERMS_RETRY_MS = 10_000;
let askedTerms: string | null = null;
let shownTerms: string | null = null;
const showTerms = async (termsId: string | null) => {
  byId<HTMLInputElement>("accepted").disabled = shownTerms !== termsId;
  if (termsId === askedTerms) {
    return;
  }
  askedTerms = termsId;
  const { data, error } = await rechop.legal({ locale });
  if (askedTerms !== termsId) {
    return;
  }
  shownTerms = data?.terms?.id ?? null;
  byId("terms").textContent = error
    ? messageOf(error, locale)
    : (data.terms?.text ?? "");
  byId<HTMLInputElement>("accepted").disabled = shownTerms !== termsId;
  if (shownTerms !== termsId) {
    setTimeout(() => {
      if (askedTerms === termsId) {
        askedTerms = null;
        showTerms(termsId);
      }
    }, TERMS_RETRY_MS);
  }
};

const showThanks = async (returned: string) => {
  const { data, error } = await rechop.settle({ sessionId: returned });
  byId("thanks").textContent = error
    ? messageOf(error, locale)
    : `Commande n° ${data.orderNumber} : ${data.status}`;
  if (data) {
    rechop.cart.close(data);
  }
};

const showProducts = async () => {
  const { data: products, error } = await rechop.products.list({
    locale,
    kind: "SINGLE",
    take: 6,
  });
  if (error) {
    byId("products").textContent = messageOf(error, locale);
    return;
  }
  for (const product of products) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `Ajouter ${product.name}`;
    button.addEventListener("click", async () => {
      const { data, error: unread } = await rechop.products.get(product.id, {
        locale,
      });
      if (unread) {
        byId("added").textContent = messageOf(unread, locale);
        return;
      }
      const variant = data.variants.find(
        ({ stockState }) => stockState !== "out",
      );
      byId("added").textContent = variant
        ? rechop.cart.add({ variantId: variant.id, quantity: 1 })
        : "épuisé";
    });
    byId("products").append(button);
  }
};

const render = (state: CheckoutState) => {
  const lines = state.quote?.lines ?? [];
  byId("lines").textContent = lines
    .map(
      ({ productName, quantity, totalPrice }) =>
        `${productName} × ${quantity} ${money(totalPrice, state.quote?.currency ?? "EUR")}`,
    )
    .join("\n");
  byId("total").textContent = state.quote
    ? money(state.quote.totalAmount, state.quote.currency)
    : "";
  showTerms(state.termsId);
  byId("alert").textContent =
    state.refusal?.message ?? state.failed?.message ?? "";
  byId<HTMLInputElement>("home").checked = state.method === "HOME";
  byId<HTMLInputElement>("pickup").checked = state.method === "PICKUP";
  byId<HTMLInputElement>("accepted").checked = state.accepted;
  const times = byId<HTMLSelectElement>("times");
  const offered =
    state.method === "PICKUP" ? (state.quote?.pickup?.times ?? []) : [];
  const none = document.createElement("option");
  none.value = "";
  none.textContent = "Choisir une heure";
  none.selected = !state.at;
  times.replaceChildren(
    none,
    ...offered.map((time) => {
      const option = document.createElement("option");
      option.value = time.toISOString();
      option.textContent = time.toLocaleString(locale);
      option.selected = time.getTime() === state.at?.getTime();
      return option;
    }),
  );
  const pay = byId<HTMLButtonElement>("pay");
  pay.textContent = state.confirming
    ? "Envoyer l’adresse telle quelle"
    : "Payer";
  pay.disabled = !state.ready;
  byId("state").textContent = JSON.stringify({
    ready: state.ready,
    leaving: state.leaving,
    termsId: state.termsId,
    code: state.refusal?.code ?? null,
  });
};

const showCheckout = async () => {
  const [store, legal] = await Promise.all([
    rechop.store(),
    rechop.legal({ locale }),
  ]);
  if (!(store.data && legal.data)) {
    byId("alert").textContent = messageOf(
      store.error ?? legal.error ?? undefined,
      locale,
    );
    return;
  }
  const checkout = createCheckout(rechop, {
    locale,
    store: store.data,
    termsId: legal.data.terms?.id ?? null,
    pages: { thanks: "thanks", cart: "./", withdrawal: "withdrawal" },
  });
  checkout.subscribe(() => render(checkout.get()));
  checkout.start();
  render(checkout.get());
  byId("home").addEventListener("change", () => checkout.ship());
  byId("pickup").addEventListener("change", () => checkout.collect());
  byId<HTMLSelectElement>("times").addEventListener("change", (event) => {
    const { value } = event.target as HTMLSelectElement;
    checkout.pickTime(value ? new Date(value) : undefined);
  });
  byId<HTMLInputElement>("accepted").addEventListener("change", (event) =>
    checkout.accept((event.target as HTMLInputElement).checked),
  );
  byId<HTMLFormElement>("buyer").addEventListener("submit", (event) => {
    event.preventDefault();
    const typed = new FormData(event.target as HTMLFormElement);
    const text = (name: string) => String(typed.get(name) ?? "");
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
};

const sessionId = new URLSearchParams(window.location.search).get("session_id");
if (window.location.pathname.endsWith("/thanks") && sessionId) {
  showThanks(sessionId);
} else {
  showProducts();
  showCheckout();
}

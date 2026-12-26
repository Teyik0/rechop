import type { Data, Rechop } from "@rechop/sdk";
import { messageOf } from "@rechop/sdk";
import { useCart, useCheckout } from "@rechop/sdk/react";
import type { FormEvent } from "react";
import { useEffect, useState } from "react";

const locale = "fr";

export interface ShopProps {
  products: Pick<Data<"products">[number], "id" | "name">[];
  rechop: Rechop;
  sessionId: string | null;
  store: Data<"profile">;
  termsId: string | null;
}

const money = (cents: number, currency: string) =>
  new Intl.NumberFormat(locale, { style: "currency", currency }).format(
    cents / 100,
  );

const TERMS_RETRY_MS = 10_000;

interface ShownTerms {
  id: string | null;
  text: string;
}

function useTerms(rechop: Rechop, termsId: string | null) {
  const [shown, setShown] = useState<ShownTerms>({ id: null, text: "" });
  useEffect(() => {
    let current = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const { data, error } = await rechop.legal({ locale });
      if (!current) {
        return;
      }
      const next = error
        ? { id: null, text: messageOf(error, locale) }
        : { id: data.terms?.id ?? null, text: data.terms?.text ?? "" };
      setShown(next);
      if (next.id !== termsId) {
        retry = setTimeout(read, TERMS_RETRY_MS);
      }
    };
    if (termsId) {
      read();
    }
    return () => {
      current = false;
      clearTimeout(retry);
    };
  }, [rechop, termsId]);
  return shown;
}

function Thanks({
  rechop,
  sessionId,
}: Pick<ShopProps, "rechop"> & { sessionId: string }) {
  const [text, setText] = useState("");
  useEffect(() => {
    const settle = async () => {
      const { data, error } = await rechop.settle({ sessionId });
      setText(
        error
          ? messageOf(error, locale)
          : `Commande n° ${data.orderNumber} : ${data.status}`,
      );
      if (data) {
        rechop.cart.close(data);
      }
    };
    settle();
  }, [rechop, sessionId]);
  return <p id="thanks">{text}</p>;
}

function Checkout({
  rechop,
  store,
  termsId,
}: Omit<ShopProps, "products" | "sessionId">) {
  const checkout = useCheckout(rechop, {
    locale,
    store,
    termsId,
    pages: { thanks: "thanks", cart: "./", withdrawal: "withdrawal" },
  });
  const terms = useTerms(rechop, checkout.termsId);
  const order = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const typed = new FormData(event.currentTarget);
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
  };
  return (
    <form id="buyer" onSubmit={order}>
      <pre id="lines">
        {checkout.quote?.lines
          .map(
            ({ productName, quantity, totalPrice }) =>
              `${productName} × ${quantity} ${money(totalPrice, checkout.quote?.currency ?? "EUR")}`,
          )
          .join("\n")}
      </pre>
      <p>
        Total{" "}
        <span id="total">
          {checkout.quote
            ? money(checkout.quote.totalAmount, checkout.quote.currency)
            : ""}
        </span>
      </p>
      <label>
        <input
          checked={checkout.method === "HOME"}
          id="home"
          onChange={() => checkout.ship()}
          type="radio"
        />{" "}
        Livraison
      </label>
      <label>
        <input
          checked={checkout.method === "PICKUP"}
          id="pickup"
          onChange={() => checkout.collect()}
          type="radio"
        />{" "}
        Retrait
      </label>
      <select
        aria-label="Heure de retrait"
        id="times"
        onChange={(event) =>
          checkout.pickTime(
            event.target.value ? new Date(event.target.value) : undefined,
          )
        }
        value={checkout.at?.toISOString() ?? ""}
      >
        <option value="">Choisir une heure</option>
        {(checkout.method === "PICKUP"
          ? (checkout.quote?.pickup?.times ?? [])
          : []
        ).map((time) => (
          <option key={time.toISOString()} value={time.toISOString()}>
            {time.toLocaleString(locale)}
          </option>
        ))}
      </select>
      <label>
        Nom <input name="name" required />
      </label>
      <label>
        E-mail <input name="email" required type="email" />
      </label>
      <label>
        Adresse <input name="line1" />
      </label>
      <label>
        Code postal <input name="postalCode" />
      </label>
      <label>
        Ville <input name="city" />
      </label>
      <label>
        <input
          checked={checkout.accepted}
          disabled={terms.id !== checkout.termsId}
          id="accepted"
          onChange={(event) => checkout.accept(event.target.checked)}
          type="checkbox"
        />{" "}
        J’accepte les conditions générales de vente
      </label>
      <details>
        <summary>Lire les conditions générales de vente</summary>
        <pre id="terms">{terms.text}</pre>
      </details>
      <p id="alert" role="alert">
        {checkout.refusal?.message ?? checkout.failed?.message}
      </p>
      <button disabled={!checkout.ready} id="pay" type="submit">
        {checkout.confirming ? "Envoyer l’adresse telle quelle" : "Payer"}
      </button>
      <pre id="state">
        {JSON.stringify({
          ready: checkout.ready,
          leaving: checkout.leaving,
          termsId: checkout.termsId,
          code: checkout.refusal?.code ?? null,
        })}
      </pre>
    </form>
  );
}

export function Shop({
  rechop,
  store,
  termsId,
  products,
  sessionId,
}: ShopProps) {
  const cart = useCart(rechop);
  const [added, setAdded] = useState("");
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  if (sessionId) {
    return <Thanks rechop={rechop} sessionId={sessionId} />;
  }
  const add = async (id: string) => {
    const { data, error } = await rechop.products.get(id, { locale });
    if (error) {
      setAdded(messageOf(error, locale));
      return;
    }
    const variant = data.variants.find(
      ({ stockState }) => stockState !== "out",
    );
    setAdded(
      variant
        ? rechop.cart.add({ variantId: variant.id, quantity: 1 })
        : "épuisé",
    );
  };
  return (
    <main data-hydrated={hydrated}>
      <h1>Boutique React</h1>
      <p id="count">{cart.items.length} ligne(s)</p>
      <section id="products">
        {products.map(({ id, name }) => (
          <button key={id} onClick={() => add(id)} type="button">
            Ajouter {name}
          </button>
        ))}
      </section>
      <p id="added" role="status">
        {added}
      </p>
      <Checkout rechop={rechop} store={store} termsId={termsId} />
    </main>
  );
}

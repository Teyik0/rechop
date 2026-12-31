import type { Data } from "@rechop/sdk";
import { createRechop } from "@rechop/sdk";
import { useAccount, useCart, useCheckout, useQuote } from "@rechop/sdk/react";

declare const store: Data<"profile">;
declare const termsId: string | null;

// #region hooks
const rechop = createRechop({ storeId: "your-store-id" });

export function CartBadge() {
  const cart = useCart(rechop);
  return <span>{cart.items.length}</span>;
}

export function Total() {
  const { quote, pending, failed } = useQuote(rechop, { locale: "en" });
  if (failed) {
    return <p role="alert">{failed.message}</p>;
  }
  return <p aria-busy={pending}>{quote?.totalAmount}</p>;
}

export function Pay() {
  const checkout = useCheckout(rechop, {
    locale: "en",
    store,
    termsId,
    pages: { thanks: "/thanks", cart: "/cart", withdrawal: "/withdrawal" },
  });
  const { quote } = checkout;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const typed = new FormData(event.currentTarget);
        const text = (field: string) => String(typed.get(field) ?? "");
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
      }}
    >
      {/* the name, email, line1, postalCode and city fields */}
      {quote ? (
        <p>
          {quote.totalAmount}{" "}
          {quote.pickup
            ? `Pickup at ${quote.pickup.name}, ${checkout.at?.toLocaleString("en") ?? ""}`
            : `Delivery within ${quote.shipping?.maxDays ?? ""} days`}
        </p>
      ) : null}
      <label>
        <input
          checked={checkout.accepted}
          onChange={(event) => checkout.accept(event.target.checked)}
          type="checkbox"
        />
        I accept the{" "}
        {/* a page of your site that shows legal().terms, read on the server */}
        <a
          href={`/terms?id=${checkout.termsId}`}
          rel="noreferrer"
          target="_blank"
        >
          terms of sale
        </a>
      </label>
      <p role="alert">
        {checkout.refusal?.message ??
          checkout.failed?.message ??
          quote?.blockedBy}
      </p>
      <button disabled={!checkout.ready} type="submit">
        Pay
      </button>
    </form>
  );
}

export function Account() {
  const { customer, signOut } = useAccount(rechop);
  if (customer === undefined) {
    return null; // not read yet
  }
  return customer ? (
    <button onClick={() => signOut()} type="button">
      Sign out {customer.name}
    </button>
  ) : (
    <a href="/sign-in">Sign in</a>
  );
}
// #endregion

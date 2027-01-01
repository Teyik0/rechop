# React

`@rechop/sdk/react` has four hooks over the same client. They need React 18 or later, render on a server without `window`, and pick up the cart and the customer after hydration.

<!-- snippet: react.tsx#hooks -->

```tsx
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
```

- `useCart(rechop)` is the cart, `{ items, discountCode?, replaces? }`: empty on the server and in the first render, then the visitor's.
- `useQuote(rechop, { locale, delivery? })` is the price of the cart, asked again whenever the cart, the delivery or the customer changes, with `price()` to ask now. See [Cart and quote](cart.md).
- `useCheckout(rechop, options)` is the state of a [checkout](checkout.md) with its actions: `ship`, `collect`, `pickTime`, `accept`, `price` and `order`. Its options are read once, when the component mounts. The box of the terms links to a page of your site that shows `legal().terms`, read on the server: after `TERMS_CHANGED`, `checkout.termsId` names the new terms and the box is unticked, so the customer reads them before ticking it again.
- `useAccount(rechop)` is the signed-in `customer` (`undefined` until the session is read, `null` when nobody is signed in) with every action of [`account`](accounts.md).

Create the client once, outside your components (or in a module of its own), so every hook shares its cart and its session. Read the catalog on the server for the first render, as your framework does, then let these hooks run in the browser.

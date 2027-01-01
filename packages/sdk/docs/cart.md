# Cart and quote

Rechop keeps no cart on its server. The cart lives in the visitor's `localStorage`, one per store, shared by their tabs, and the server prices it whenever the page asks: the prices, the discounts, the stock and the delivery always come from Rechop, never from the page.

## Add

<!-- snippet: cart.ts#add -->

```ts
const added = rechop.cart.add({ variantId, quantity: 1 });
// "added", "full" (MAX_LINES lines, or MAX_QUANTITY of one), or "unsaved" outside a browser
show(added, MAX_LINES, MAX_QUANTITY);

// a pack with a choice: one selection per option the customer picked
rechop.cart.add({
  variantId: packVariantId,
  quantity: 1,
  selections: [{ optionId, variantId: pickedVariantId, quantity: 1 }],
});
```

A cart holds at most `MAX_LINES` lines and `MAX_QUANTITY` of each. Adding what is already there adds to its quantity. On a server, or when the browser refuses `localStorage`, the cart is always empty and nothing is saved, so two visitors' carts never mix.

## Change

<!-- snippet: cart.ts#change -->

```ts
const [first] = rechop.cart.get().items;
if (first) {
  rechop.cart.setQuantity(first, 3); // 0 removes the line
}
rechop.cart.setCode("WELCOME10"); // undefined removes it
show(rechop.cart.count()); // how many items, for the badge of the cart
rechop.cart.clear();
```

## Follow it

<!-- snippet: cart.ts#subscribe -->

```ts
const stop = rechop.cart.subscribe(() => {
  show(rechop.cart.get()); // { items, discountCode?, replaces? }, the same object until it changes
});
stop();
```

`subscribe` calls back on every change, in this tab or another one. `get()` returns the same object until the cart changes, so it fits `useSyncExternalStore` ([React](react.md) has `useCart`).

## Price it

<!-- snippet: cart.ts#quote -->

```ts
const {
  data: quote,
  error,
  removed,
} = await rechop.cart.quote({
  locale: "en",
  country: "FR", // or { delivery: "PICKUP", locationId }
});
if (error) {
  show(messageOf(error, "en"));
} else {
  if (removed) {
    show("Some items are no longer sold and left the cart.");
  }
  for (const line of quote.lines) {
    // issue: INSUFFICIENT_STOCK, UNAVAILABLE, CHOICE_INCOMPLETE, CHOICE_UNAVAILABLE
    show(line.productName, line.quantity, line.totalPrice, line.issue);
    if (line.item) {
      rechop.cart.setQuantity(line.item, line.quantity + 1); // a gift has no item
    }
  }
  show(quote.subtotalAmount, quote.shippingAmount, quote.discountAmount);
  show(quote.totalAmount, quote.currency, quote.shipping?.maxDays);
  show(quote.promotions, quote.pickupLocations);
}
```

`cart.quote()` asks the server for the price of the saved cart, delivery included, and removes the lines no longer sold (`removed` says so: tell the visitor). Each line gives back the `item` it prices, or `null` for a gift a discount added: change the cart with `line.item`, since a line leaves out a choice its pack no longer offers. A line with an `issue` cannot be ordered as it is: show it, with `messageOf({ code: line.issue }, locale)`.

The quote also gives `promotions`: each discount with its `status` (`applied`, `almost` with what is `missingAmount` or `missingQuantity`, `outranked` by a better one, or `unavailable`). A code typed into the cart that does not apply stays in the cart: `quote.discount` is `{ code, problem, missing }`, where `problem` says why in a sentence (null when it applies) and `missing` is the amount still to add for its minimum.

The delivery is `country` for shipping (by default, the country the visitor connects from when the store ships there, otherwise the cheapest; `quote.shipping.country` says which), or `delivery: "PICKUP"` with a `locationId`. The [checkout](checkout.md) does this for you, and prices the cart again whenever the cart, the delivery or the signed-in customer changes.

## What to tell the customer

Three fields of the quote say something the customer must read before paying:

- `blockedBy` says why the order would be refused, in a sentence (`null` when it would not): an empty cart, a line out of stock, a country the store does not ship to. The checkout is not `ready` while it is set: show it beside the disabled button.
- `line.perishable` is `true` for what spoils quickly, such as a cooked dish: the law gives no right to withdraw from it. Say so on the line, before the customer pays.
- `taxScheme` is how the total is taxed: `DOMESTIC`, the total includes the French VAT of `taxes`; `FRANCHISE`, the merchant is VAT exempt, so show no VAT nor "TTC"; `EXPORT`, no French VAT, and taxes may be due on arrival. It is `null` while the merchant has not said who sells.

## Before adding

<!-- snippet: cart.ts#preview -->

```ts
const item: CartItem = { variantId, quantity: 2 };
const { data: before } = await rechop.quote(withItem(rechop.cart.get(), item), {
  locale: "en",
});
show(before?.totalAmount); // the total once added, nothing saved yet
```

`withItem(cart, item)` gives the cart an `add` would make, without saving it: price it with `rechop.quote()` to show the total before the visitor adds.

## Discount codes

Trying many codes that do not exist from one network in a minute is refused (`DISCOUNT_ATTEMPTS_EXCEEDED`; a code that exists is not counted by the quote, every code is by the order): the price is then given without the code, with the refusal beside it, and an order sent meanwhile leaves the code out, as priced. To price the saved cart that way yourself:

<!-- snippet: cart.ts#without-code -->

```ts
const { data: plain } = await rechop.cart.quote(
  { locale: "en" },
  { withoutCode: true },
);
show(plain?.totalAmount);
```

## Lines

<!-- snippet: cart.ts#keys -->

```ts
show(itemKey(item), sameItem(item, { ...item, quantity: 5 }), EMPTY_CART);
```

`itemKey(item)` names a line (its variant and its choices, whatever their order), for a React `key`; `sameItem` compares two. `EMPTY_CART` is the cart with no line.

## Orders placed

The checkout records in the cart what it ordered, so you need not: `cart.setPlaced(orderId)` names the order placed from this browser, which `cart.close()` empties the cart for once it is paid, and `cart.setReplaces(orderId)` names a guest's unpaid order, which the next order of this browser replaces rather than adding a second one (its stock and its code count as free in the quote). An order already paid is never replaced: the server then refuses with `ORDER_NOT_REPLACEABLE`, and the checkout forgets it.

## Watch the price without React

<!-- snippet: cart.ts#watch -->

```ts
const watched = watchQuote(rechop, {
  locale: "en",
  delivery: { country: "FR" },
});
watched.subscribe(() => {
  const { quote: priced, pending, failed } = watched.get();
  show(priced?.totalAmount, pending, failed?.message);
});
const stopWatching = watched.start(); // prices again when the cart or the customer changes
watched.setDelivery({ delivery: "PICKUP", locationId: "location-id" });
stopWatching();
```

`watchQuote` keeps a quote up to date, like `useQuote`: it prices again when the cart, the delivery or the signed-in customer changes, and only shows the answer to the last question asked.

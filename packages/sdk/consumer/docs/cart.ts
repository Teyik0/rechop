import type { CartItem } from "@rechop/sdk";
import {
  createRechop,
  EMPTY_CART,
  itemKey,
  MAX_LINES,
  MAX_QUANTITY,
  messageOf,
  sameItem,
  watchQuote,
  withItem,
} from "@rechop/sdk";

declare const show: (...values: unknown[]) => void;
declare const variantId: string;
declare const packVariantId: string;
declare const optionId: string;
declare const pickedVariantId: string;

const rechop = createRechop({ storeId: "your-store-id" });

// #region add
const added = rechop.cart.add({ variantId, quantity: 1 });
// "added", "full" (MAX_LINES lines, or MAX_QUANTITY of one), or "unsaved" outside a browser
show(added, MAX_LINES, MAX_QUANTITY);

// a pack with a choice: one selection per option the customer picked
rechop.cart.add({
  variantId: packVariantId,
  quantity: 1,
  selections: [{ optionId, variantId: pickedVariantId, quantity: 1 }],
});
// #endregion

// #region change
const [first] = rechop.cart.get().items;
if (first) {
  rechop.cart.setQuantity(first, 3); // 0 removes the line
}
rechop.cart.setCode("WELCOME10"); // undefined removes it
show(rechop.cart.count()); // how many items, for the badge of the cart
rechop.cart.clear();
// #endregion

// #region subscribe
const stop = rechop.cart.subscribe(() => {
  show(rechop.cart.get()); // { items, discountCode?, replaces? }, the same object until it changes
});
stop();
// #endregion

// #region quote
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
// #endregion

// #region preview
const item: CartItem = { variantId, quantity: 2 };
const { data: before } = await rechop.quote(withItem(rechop.cart.get(), item), {
  locale: "en",
});
show(before?.totalAmount); // the total once added, nothing saved yet
// #endregion

// #region without-code
const { data: plain } = await rechop.cart.quote(
  { locale: "en" },
  { withoutCode: true },
);
show(plain?.totalAmount);
// #endregion

// #region keys
show(itemKey(item), sameItem(item, { ...item, quantity: 5 }), EMPTY_CART);
// #endregion

// #region watch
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
// #endregion

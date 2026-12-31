import { createRechop, messageOf } from "@rechop/sdk";

declare const show: (...values: unknown[]) => void;

// #region readme
const rechop = createRechop({ storeId: "your-store-id" });

const { data: products, error } = await rechop.products.list({ locale: "en" });
if (error) {
  show(messageOf(error, "en")); // every call answers { data, error } and never throws
} else {
  show(products.map(({ name, priceMin }) => `${name}: ${priceMin}`));
}
// #endregion

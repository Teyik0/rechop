// #region readme
import { createRechop, messageOf } from "@rechop/sdk";

const rechop = createRechop({ storeId: "your-store-id" });

const { data: products, error } = await rechop.products.list({ locale: "en" });
if (error) {
  console.error(messageOf(error, "en")); // every call answers { data, error } and never throws
} else {
  console.log(products.map(({ name, priceMin }) => `${name}: ${priceMin}`));
}
// #endregion

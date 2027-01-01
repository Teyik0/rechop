import {
  createRechop,
  hasPostalCode,
  INLINE_PICKS,
  legalBlocks,
  localNow,
  messageOf,
  openState,
  postalCodePattern,
  SKIP_MAX,
  TAKE_MAX,
  WEEKDAYS,
  weekLines,
} from "@rechop/sdk";

declare const show: (...values: unknown[]) => void;

// #region client
const rechop = createRechop({ storeId: "your-store-id" });

const { data: products, error } = await rechop.products.list({
  locale: "en",
  take: 12,
});
if (error) {
  show(messageOf(error, "en")); // one sentence, in French or English
} else {
  show(
    products.map(({ name, slug, priceMin, img }) => [
      name,
      slug,
      priceMin,
      img,
    ]),
  );
}
// #endregion

// #region store
const { data: store } = await rechop.store();
// name, currency, locales (the languages it serves, one isDefault),
// shipping (one rate per country), googleSignIn, mcpUrl
show(store?.locales.find(({ isDefault }) => isDefault)?.code);
// #endregion

// #region products
const listed = await rechop.products.list({
  locale: "en",
  kind: "SINGLE", // or "BUNDLE" for packs
  categories: ["category-id"],
  collection: "featured", // a collection's handle
  sortBy: "priceMin",
  sortDir: "asc",
  skip: 0,
  take: TAKE_MAX,
});
const { data: count } = await rechop.products.count();
const { data: product } = await rechop.products.bySlug("ras-el-hanout", {
  locale: "en",
});
const { data: same } = await rechop.products.get("product-id", {
  locale: "en",
});
show(listed.data?.length, count, product?.variants, same?.images, SKIP_MAX);
// #endregion

// #region picks
// A pack option shows its first INLINE_PICKS choices; ask for the rest.
const { data: more } = await rechop.products.picks("pack-id", "option-id", {
  locale: "en",
  take: 24,
});
show(INLINE_PICKS, more?.picks, more?.next); // next: the cursor of the page after
// #endregion

// #region categories
const { data: categories } = await rechop.categories.list({ locale: "en" });
const { data: categoryCount } = await rechop.categories.count();
const { data: category } = await rechop.categories.get("category-id", {
  locale: "en",
});
show(categories, categoryCount, category?.attributes);
// #endregion

// #region places
const { data: places } = await rechop.locations();
for (const place of places ?? []) {
  const state = openState(place, new Date());
  // { open: true, closes, today } or { open: false, next: { on, at, ahead }, today }
  show(place.name, place.address, place.pickup, state);
  for (const line of weekLines(place.hours.week)) {
    show(line); // days of equal hours grouped
  }
  show(localNow(place.hours.timeZone, new Date()), WEEKDAYS);
}
// #endregion

// #region gallery
const { data: photos } = await rechop.gallery({ locale: "en" });
show(photos?.map(({ urlMedium, caption }) => [urlMedium, caption]));
// #endregion

// #region legal
const { data: legal } = await rechop.legal({ locale: "en" });
for (const block of legalBlocks(legal?.terms?.text ?? "")) {
  show(block); // the headings and paragraphs of the terms
}
show(legal?.seller, legal?.privacy);
// #endregion

// #region address
show(hasPostalCode("IE"), postalCodePattern("FR"));
// #endregion

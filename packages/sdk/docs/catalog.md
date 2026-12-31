# Catalog

Everything a page shows about the store comes from Rechop: the products, their prices and stock, the categories, the places and their opening hours, the photos and the legal texts. The merchant edits them in the dashboard, or through an AI agent; the site only reads them.

## The client

<!-- snippet: catalog.ts#client -->

```ts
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
```

Every call answers `{ data, error }` and never throws: a network failure is `NETWORK_ERROR`, an answer the SDK cannot read is `UNEXPECTED_ANSWER`. `error` is the refusal itself, with its `status`, its `code` and its own fields; `messageOf(error, locale)` gives one sentence for it, in French for `"fr"` and in English otherwise. Their types come from the server, so an editor shows each field. [Error codes](errors.md) lists them all.

`createRechop` takes `storeId`, and also `apiUrl` (by default `https://api.rechop.app`, exported as `API_URL`), your own `fetch`, and `session` for [customer accounts](accounts.md).

The catalog calls carry no credential, so they work the same in a browser and on a server: read on the server for pages that search engines index, then let the browser keep the cart and send the order (see [Checkout](checkout.md)). Rechop caches their answers for a minute, and refuses an address that calls more than 300 times in 10 seconds (`TOO_MANY_REQUESTS`, for 10 seconds): read lists rather than one product after another, and cache your pages.

## The store

<!-- snippet: catalog.ts#store -->

```ts
const { data: store } = await rechop.store();
// name, currency, locales (the languages it serves, one isDefault),
// shipping (one rate per country), googleSignIn, mcpUrl
show(store?.locales.find(({ isDefault }) => isDefault)?.code);
```

`store()` gives the store's name, its `currency`, the languages it serves (`locales`, one of them `isDefault`), its shipping rates (`shipping`: a `country`, an `amount` and `maxDays`, the longest delivery in days), `freeShippingFrom`, `contactEmail`, `googleSignIn` (whether to show a Google button, see [Customer accounts](accounts.md)) and `mcpUrl`.

`mcpUrl` is the address of the store's MCP server, where an AI assistant buys for its user without an account. Link it from the site for those who shop through an assistant. It is null while Rechop serves no domain for the store.

Every read that has text takes a `locale` the store serves: another one is refused (`STORE_LOCALE_NOT_SERVED`).

## Products

<!-- snippet: catalog.ts#products -->

```ts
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
```

- `products.list` gives the published products of the store, with `name`, `slug`, `stockState` (`in`, `low` or `out`), `priceMin` and `priceMax`, `img` and `imgMedium`. It filters by `name`, `kind`, `categories`, `collection` (a collection's handle, such as `featured`) or `ids`, sorts by `sortBy` and `sortDir`, and pages with `skip` (up to `SKIP_MAX`) and `take` (up to `TAKE_MAX`).
- `products.get` and `products.bySlug` give one product with its `images` and `variants`: each variant has its `id`, `price`, `stockState` and `attributeValues`. Use the `slug` in your addresses.
- `products.count` and `categories.count` say how many there are.
- Prices are integers in the smallest unit of the store's currency (cents), VAT included: `1290` is 12,90 €.
- Names are stored in lowercase: put the capital letter in your page, with CSS (`text-transform`) or in code.
- Dates (`createdAt`, a pickup time…) arrive as `Date` objects.

## Packs

A pack is a product of kind `BUNDLE`. Each of its variants has `slots`, each slot a `quantity` and its `options`: one option makes a fixed slot, several options, or a collection, let the customer choose. Each option costs its `surcharge` more. To add a pack with choices to the cart, give one `selection` per option chosen (see [Cart and quote](cart.md#add)).

A collection option carries its first `INLINE_PICKS` variants; read the others page by page:

<!-- snippet: catalog.ts#picks -->

```ts
// A pack option shows its first INLINE_PICKS choices; ask for the rest.
const { data: more } = await rechop.products.picks("pack-id", "option-id", {
  locale: "en",
  take: 24,
});
show(INLINE_PICKS, more?.picks, more?.next); // next: the cursor of the page after
```

## Categories

<!-- snippet: catalog.ts#categories -->

```ts
const { data: categories } = await rechop.categories.list({ locale: "en" });
const { data: categoryCount } = await rechop.categories.count();
const { data: category } = await rechop.categories.get("category-id", {
  locale: "en",
});
show(categories, categoryCount, category?.attributes);
```

A category has a `name`, an `image` and `attributes`, each with its `values`: the variants of a product name the values they hold in `attributeValues`.

## Places and opening hours

`locations()` gives the places of the store that have opening hours: their `name`, `address`, `hours` (a `timeZone` and a `week`), `exceptions` (closures and special hours, by date) and `pickup` (null when the place offers no pickup, otherwise its `instructions` and `readyMinutes`). The SDK ships the rules the server follows, so a page shows them the way Rechop counts them:

<!-- snippet: catalog.ts#places -->

```ts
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
```

- `openState(place, now)` says whether the place is open now and until when, or when it opens next (`on`, `at`, and `ahead`, the days until then), exceptions included, in the place's own time zone; `next` is `undefined` for a place closed for a whole year. `today` is the place's own date.
- `weekLines(week)` groups the days of equal hours, for a table of the week; `WEEKDAYS` lists the keys of `week` in order.
- `localNow(timeZone, now)` gives the date and time of the place.

## Photos

<!-- snippet: catalog.ts#gallery -->

```ts
const { data: photos } = await rechop.gallery({ locale: "en" });
show(photos?.map(({ urlMedium, caption }) => [urlMedium, caption]));
```

`gallery()` gives the store's own photos (a room, a team, a kitchen), in order, each in three sizes with its caption in the language asked.

## Legal texts

<!-- snippet: catalog.ts#legal -->

```ts
const { data: legal } = await rechop.legal({ locale: "en" });
for (const block of legalBlocks(legal?.terms?.text ?? "")) {
  show(block); // the headings and paragraphs of the terms
}
show(legal?.seller, legal?.privacy);
```

`legal()` gives the merchant's `seller` identity (for the legal notice), and the `terms` and `privacy` policy in force in that language, each with its `id` and its `text`. `legalBlocks(text)` splits a text into its headings and paragraphs. The checkout sends the `id` of the terms shown (see [Checkout](checkout.md)).

## Addresses

<!-- snippet: catalog.ts#address -->

```ts
show(hasPostalCode("IE"), postalCodePattern("FR"));
```

`hasPostalCode(country)` says whether an address there needs a postal code, and `postalCodePattern(country)` gives the `pattern` of its field.

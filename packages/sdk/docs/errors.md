# Error codes

Every call answers `{ data, error }`. `error.code` names the refusal, `error.status` is its HTTP status (0 when no answer came), and some refusals carry their own fields, typed for each call (`Problem<"checkout">`):

- `PICKUP_TIME_GONE` has `times`, the pickup times still offered;
- `TERMS_CHANGED` has `termsId`, the terms now in force;
- `STORE_NOT_READY` has `missing`: `SELLER`, `TERMS`, `PRIVACY`;
- `CODE_LIMIT_REACHED`, `SIGN_IN_LIMIT_REACHED`, `GOOGLE_LIMIT_REACHED` and `ADDRESS_LIMIT_REACHED` have `resetAt`;
- `PATCH_REJECTED` (back-office) has `details.problems`, each with its own code.

Show `messageOf(error, locale)`: it gives the sentence below, in French for `"fr"` and in English otherwise. Pass your own sentences as its third argument, `{ CART_EMPTY: "…" }`; a code it does not know gives the server's `detail`.

This page is written from the SDK itself (`messages.ts`, `admin-messages.ts` and the contract of each route), so it lists every code of this version.

## Store, cart, checkout and accounts

Its sentences are `MESSAGES` of `@rechop/sdk`, which `messageOf` reads.

<!-- codes: store -->

| Code | Sentence | Answered by |
| ---- | -------- | ----------- |
| `ACCOUNT_CHANGED` | The account signed in has changed. Check your order, then confirm again. | the checkout, before it sends |
| `ACCOUNT_NAME_REQUIRED` | Give your name to order with your account. | `checkout` |
| `ADDRESS_LIMIT_REACHED` | Too many address searches. Type your address by hand. | `account.addresses.read`, `account.addresses.suggest` |
| `ADDRESS_NOT_FOUND` | This address cannot be found. Check the number, street, postal code and city. | `checkout` |
| `ADDRESS_UNAVAILABLE` | This address could not be read. Type it by hand. | `account.addresses.read` |
| `ADDRESS_UNCONFIRMED` | We could not verify this address. Correct it, or send it as it is. | `checkout` |
| `ASSORTMENT_WITHOUT_STORE` | This page cannot be shown right now. | `products.list` |
| `BUYER_GONE` | This customer account was deleted: nothing was ordered. | `checkout` |
| `BUYER_REQUIRED` | Give your name and your email to order. | `checkout` |
| `CART_EMPTY` | Your cart is empty. | `checkout` |
| `CATALOG_BUSY` | The catalog just changed. Try again in a moment. | `checkout` |
| `CATEGORY_NOT_FOUND` | This category no longer exists. | `categories.get` |
| `CHECKOUT_IN_PROGRESS` | A payment is already open for this order. Finish it, or try again in a moment. | `checkout` |
| `CHECKOUT_LIMIT_REACHED` | Too many orders were started from your network or with your account. Try again in an hour. | `checkout` |
| `CHOICE_INCOMPLETE` | A box changed: remove it and choose again. | `checkout`, `quote` |
| `CHOICE_UNAVAILABLE` | An item chosen in a box is no longer available: remove it. | `checkout`, `quote` |
| `CODE_INVALID` | This code is wrong, already used or older than 10 minutes. Ask for a new one. | `account.delete`, `account.signIn`, `account.signUp`, `account.resetPassword` |
| `CODE_LIMIT_REACHED` | Too many codes were asked. Use the last one received, or try again later. | `account.sendCode`, `account.signIn`, `account.signUp`, `account.resetPassword` |
| `CODE_NOT_SENT` | The email could not be sent. Ask for a code again in a moment. | `account.sendCode`, `account.signIn`, `account.signUp`, `account.resetPassword` |
| `COUNTRY_NOT_SHIPPED` | This store does not ship to this country. | `checkout` |
| `DATABASE_FAILURE` | Something went wrong. Try again in a moment. | any call |
| `DATABASE_WRITE_UNAVAILABLE` | The store is unavailable for a moment. Try again shortly. | any call |
| `DISCOUNT_ALREADY_USED` | This code was already used with this email. | `checkout` |
| `DISCOUNT_ATTEMPTS_EXCEEDED` | Too many tries. Try again in a minute. | `checkout`, `quote` |
| `DISCOUNT_CODE_NOT_FOUND` | This code does not exist. | `checkout` |
| `DISCOUNT_EXHAUSTED` | This code is no longer available. | `checkout` |
| `DISCOUNT_HELD` | A payment with this code is already open. Finish it, or try again in a minute. | `checkout` |
| `DISCOUNT_NOT_APPLICABLE` | This code does not apply to this cart. | `checkout` |
| `DISCOUNT_NOT_IN_STORE` | This code is not valid in this store. | `checkout` |
| `EMAIL_CODE_REQUIRED` | To link Google to this address, type the code we just emailed you. | `account.get().googleError`, after the return from Google |
| `GOOGLE_EMAIL_UNVERIFIED` | Google has not verified the email address of this account. Sign in with a code sent by email. | `account.get().googleError`, after the return from Google |
| `GOOGLE_LIMIT_REACHED` | Too many sign-ins with Google were started. Sign in with a code sent by email, or try again later. | `account.signInWithGoogle` |
| `GOOGLE_SIGN_IN_CANCELLED` | Signing in with Google did not go through. | `account.get().googleError`, after the return from Google |
| `GOOGLE_UNAVAILABLE` | Signing in with Google is unavailable. Sign in with a code sent by email. | `account.signInWithGoogle`, `account.get().googleError`, after the return from Google |
| `INSUFFICIENT_STOCK` | Not enough stock for an item. Check your cart. | `checkout`, `quote` |
| `INVALID_CREDENTIALS` | This email and this password do not match. You can also get a code by email. | `account.signIn`, `account.signUp`, `account.resetPassword` |
| `INVALID_TEXT` | A text you typed holds characters that are not allowed. Correct it. | any call |
| `LOCALE_NOT_AVAILABLE` | This language is not available. | `categories.list`, `checkout`, `products.picks`, `products.get`, `products.bySlug`, `products.list` |
| `NETWORK_ERROR` | The store cannot be reached. Check your connection, then try again. | any call |
| `NOT_IN_BROWSER` | Checking out happens in the browser. | the checkout, before it sends |
| `NO_DELIVERY` | This store neither ships nor offers pickup yet. | the checkout, before it sends |
| `NO_PICKUP_TIME` | Choose an open pickup place and a pickup time. | the checkout, before it sends |
| `OPTION_NOT_FOUND` | This choice no longer exists in this box. | `products.picks` |
| `ORDER_AMOUNT_TOO_LARGE` | This cart is over the largest amount of an order. | `checkout` |
| `ORDER_AMOUNT_TOO_SMALL` | The amount is too small for a card payment. | `checkout` |
| `ORDER_AWAITING_PAYMENT` | An order awaits its payment. Pay it, or try again in an hour. | `account.delete` |
| `ORDER_NOT_FOUND` | We cannot find this order. | `settle` |
| `ORDER_NOT_REPLACEABLE` | Your earlier order is already paid: its confirmation was emailed to you. To place another one, send again. | `checkout` |
| `ORIGIN_NOT_ALLOWED` | This site is not linked to the store yet: signing in is refused. | `account.sendCode`, `account.signInWithGoogle`, `account.signIn`, `account.signUp`, `account.resetPassword` |
| `PASSWORD_COMPROMISED` | This password appeared in a data breach. Choose another one. | `account.signUp`, `account.resetPassword` |
| `PAYMENTS_NOT_READY` | This store does not take payments yet. | `checkout` |
| `PICKUP_NOT_OFFERED` | This place no longer offers pickup. Choose another one. | `checkout` |
| `PICKUP_TIME_GONE` | This pickup time is no longer possible. Choose another one. | `checkout` |
| `PICKUP_VAT_NOT_COMPUTED` | Pickup is not possible at this place for now. Choose delivery or another place. | `checkout` |
| `PRICE_CHANGED` | A price, the delivery time or what can be returned just changed. Check the new total, then pay. | `checkout` |
| `PRICE_SORT_WITHOUT_STORE` | This page cannot be shown right now. | `products.list` |
| `PRODUCT_NOT_FOUND` | This product is no longer for sale. | `products.picks`, `products.get`, `products.bySlug` |
| `RETURN_URL_NOT_ALLOWED` | This site is not linked to the store yet: the payment is refused. | `checkout` |
| `SESSION_NOT_FOUND` | This device is already signed out. | `account.revokeSession` |
| `SESSION_REQUIRED` | Sign in to continue. | `account.delete`, `account.export`, `account.unlinkGoogle`, `account.orders`, `account.revokeSession`, `account.sessions`, `account.update`, `account.addresses.read`, `account.addresses.suggest`, `checkout`, `quote` |
| `SHIPPING_ADDRESS_REQUIRED` | Give the delivery address, or choose pickup. | `checkout` |
| `SHIPPING_VAT_NOT_COMPUTED` | The shop cannot ship for now. Choose pickup, or try again later. | `checkout` |
| `SIGN_IN_EXPIRED` | This sign-in expired or was already used. Start again. | `account.get().googleError`, after the return from Google |
| `SIGN_IN_LIMIT_REACHED` | Too many wrong passwords. Sign in with a code sent by email, or try again in an hour. | `account.signIn`, `account.signUp`, `account.resetPassword` |
| `STORE_LOCALE_NOT_SERVED` | This store is not offered in this language. | `account.sendCode`, `account.signInWithGoogle`, `categories.list`, `categories.get`, `checkout`, `gallery`, `legal`, `products.picks`, `products.get`, `products.bySlug`, `products.list`, `quote`, `withdraw` |
| `STORE_NOT_FOUND` | This store does not exist. | any call |
| `STORE_NOT_READY` | This store does not take orders yet. | `checkout` |
| `STRIPE_UNAVAILABLE` | Payment is unavailable for a moment. Try again. | `checkout` |
| `TERMS_CHANGED` | The terms of sale just changed. Read them, then tick the box again. | `checkout` |
| `TERMS_NOT_ACCEPTED` | Accept the terms of sale to order. | the checkout, before it sends |
| `TOO_MANY_REQUESTS` | Too many requests in a short time. Try again in a few seconds. | any call |
| `UNAVAILABLE` | This item is no longer sold: remove it from the cart. | `quote` |
| `UNEXPECTED_ANSWER` | Something went wrong. Try again in a moment. | any call |
| `VARIANT_NOT_AVAILABLE` | An item is no longer for sale. Check your cart. | `checkout` |
| `WITHDRAWAL_ITEM_NOT_FOUND` | An item you chose is not part of this order. | `withdraw` |
| `WITHDRAWAL_LIMIT_REACHED` | Too many tries: nothing was recorded. Try again later, or write to the seller, which counts just as much. | `withdraw` |
| `WITHDRAWAL_ORDER_NOT_FOUND` | No paid order has this number and this email: nothing was recorded. Check both in your confirmation email. | `withdraw` |
| `validation` | Something you typed is not valid. Check the form. | any call |

<!-- /codes -->

## Back-office

Its sentences are `MESSAGES` of `@rechop/sdk/admin`, which its own `messageOf` reads.

<!-- codes: admin -->

| Code | Sentence | Answered by |
| ---- | -------- | ----------- |
| `ACTIVE_ORGANIZATION_REQUIRED` | Sign in with Rechop again to choose your organization. | any call |
| `ASSORTMENT_WITHOUT_STORE` | Choose a store to filter what it sells. | `products.list`, `products.facets` |
| `ATTRIBUTE_NAME_ALREADY_EXISTS` | Another attribute of this category already has this name. | `categories.create`, `categories.update` |
| `ATTRIBUTE_VALUED_TWICE` | A variant takes two values of the same attribute. | `products.create`, `products.update` |
| `ATTRIBUTE_VALUE_ALREADY_EXISTS` | This value already exists for this attribute. | `categories.create`, `categories.update` |
| `ATTRIBUTE_VALUE_IN_USE` | Variants use this value: change them before deleting it. | `categories.update` |
| `ATTRIBUTE_VALUE_LAST_VALUE` | An attribute keeps at least one value: delete the attribute instead. | `categories.update` |
| `ATTRIBUTE_VALUE_NOT_IN_CATEGORY` | A variant takes a value that is not in this category. | `products.create`, `products.update` |
| `BULK_PRODUCTS_REJECTED` | Nothing was saved: some products of the list need fixing. | `products.updateMany` |
| `BUNDLE_COLLECTION_NOT_FOUND` | An item of this pack no longer exists. Reload the page. | `products.create`, `products.update` |
| `BUNDLE_COMPONENT_ARCHIVED` | This pack holds archived products: unarchive them first, or take them out. | `products.create`, `products.update` |
| `BUNDLE_COMPONENT_NOT_FOUND` | An item of this pack no longer exists. Reload the page. | `products.create` |
| `BUNDLE_COMPONENT_UNPUBLISHED` | A published pack holds only published products: publish its items first, or keep the pack as a draft. | `products.create`, `products.update` |
| `BUNDLE_IN_BUNDLE` | A pack cannot hold another pack. | `products.create` |
| `BUNDLE_OPTION_DUPLICATE` | A slot offers the same item twice: keep it once. | `products.create`, `products.update` |
| `BUNDLE_SLOT_NOT_FOUND` | An item of this pack no longer exists. Reload the page. | `details.problems` of `PATCH_REJECTED` |
| `BUNDLE_STOCK_TOO_LARGE` | A pack variant takes too much of one stock. | `products.create`, `products.update` |
| `BUNDLE_VARIANT_NAME_ALREADY_EXISTS` | Another variant of this pack has this name: give each variant its own name. | `products.create`, `products.updateMany`, `products.update` |
| `CATALOG_BUSY` | The catalog kept changing while this was saved. Try again. | `products.create`, `products.delete`, `products.updateMany`, `products.update`, `stores.update` |
| `CATEGORY_ATTRIBUTE_NOT_FOUND` | An attribute or a value of this category no longer exists. Reload the page. | `details.problems` of `PATCH_REJECTED` |
| `CATEGORY_ATTRIBUTE_VALUE_NOT_FOUND` | An attribute or a value of this category no longer exists. Reload the page. | `details.problems` of `PATCH_REJECTED` |
| `CATEGORY_IN_USE` | Products use this category: move them to another one before deleting it. | `categories.delete` |
| `CATEGORY_NAME_ALREADY_EXISTS` | Another category already has this name. | `categories.create`, `categories.update` |
| `CATEGORY_NOT_FOUND` | This category no longer exists. | `categories.get`, `categories.create`, `categories.delete`, `categories.update` |
| `COLLECTION_FULL` | A collection holds at most 100 products. | `products.create`, `products.updateMany`, `products.update` |
| `COLLECTION_NOT_FOUND` | This collection no longer exists. | `collections.get` |
| `DATABASE_FAILURE` | Something went wrong. Try again in a moment. | any call |
| `DATABASE_WRITE_UNAVAILABLE` | The service is busy. Try again in a moment. | any call |
| `DUPLICATE_VARIANT_COMBINATION` | Two variants have the same attribute values. | `products.create`, `products.update` |
| `EXCEPTIONS_OVERLAP` | Two special dates of this location share a day: change or delete one of them. | `locations.update` |
| `EXCEPTION_DATES` | The last day comes before the first one. | `locations.update` |
| `EXCEPTION_LIMIT` | This location has too many special dates: delete one first. | `locations.update` |
| `EXCEPTION_NOT_FOUND` | A special date changed in the meantime. Reload the page. | `details.problems` of `PATCH_REJECTED` |
| `EXCEPTION_PAST` | These dates are already over: check the year. | `details.problems` of `PATCH_REJECTED` |
| `GALLERY_FULL` | The gallery is full: remove some photos first. | `details.problems` of `PATCH_REJECTED` |
| `HOURS_MISSING` | A special date replaces the weekly hours, and this location has none: add them too. | `locations.update` |
| `IMAGE_URL_LIMIT_REACHED` | Too many images were fetched from the web. Try again later, or send the files. | `categories.create`, `categories.update`, `products.create`, `products.update`, `stores.update` |
| `IMAGE_URL_UNREACHABLE` | An image could not be read at its web address. Send the file instead. | `categories.create`, `categories.update`, `products.create`, `products.update`, `stores.update` |
| `INSUFFICIENT_SCOPE` | This site has no access to this part of Rechop. Ask an owner on Settings › Team. | any call |
| `INSUFFICIENT_STOCK` | The stock would fall below what orders reserve. | `products.update` |
| `INVALID_BUNDLE` | This pack cannot be saved this way: check its slots, quantities and surcharges. | `products.create`, `products.update` |
| `INVALID_IMAGE` | An image cannot be read: use a JPEG, PNG or WebP of up to 50 megapixels. | `categories.create`, `categories.update`, `products.create`, `products.update`, `stores.update` |
| `INVALID_IMAGE_POSITIONS` | The order of the images changed in the meantime. Reload the page. | `products.update` |
| `INVALID_PHOTO_POSITIONS` | A photo of the gallery changed in the meantime. Reload the page. | `details.problems` of `PATCH_REJECTED` |
| `INVALID_STOCK` | The stocks no longer match the variants: link, delete or release each stock no variant uses, and unlink one before deleting it. | `products.update` |
| `INVALID_TEXT` | A text holds a character that cannot be saved. | any call |
| `INVENTORY_NOT_FOUND` | This stock no longer exists. | `inventories.get`, `inventories.levels`, `inventories.products` |
| `LAST_STORE_LOCATION` | A store sells from this location alone: pick another location for it first. | `locations.update` |
| `LOCALE_NOT_AVAILABLE` | This language is not available. | `categories.list`, `products.picks`, `products.get`, `products.bySlug`, `products.list`, `products.facets` |
| `LOCATION_NAME_TAKEN` | Another location already has this name. | `locations.update` |
| `LOCATION_NOT_FOUND` | This location no longer exists. Reload the page. | `inventories.assembly`, `locations.get`, `locations.update`, `products.create` |
| `MEMBER_REQUIRED` | You are no longer in the team of this organization. | any call |
| `NETWORK_ERROR` | Rechop cannot be reached. Try again in a moment. | any call |
| `OPTION_NOT_FOUND` | This option of the pack no longer exists. Reload the page. | `products.picks` |
| `PACK_NOT_ASSEMBLABLE` | Only a fixed pack whose items have a counted stock can be assembled ahead. | `inventories.assembly` |
| `PACK_READY_LEFT` | Ready-made packs of this variant are in stock: sell them or take them apart before changing what it holds or deleting it. | `products.delete`, `products.update` |
| `PACK_VARIANT_NOT_FOUND` | This pack variant no longer exists. Reload the page. | `inventories.assembly` |
| `PATCH_REJECTED` | Nothing was saved: some items changed or no longer exist. Reload the page and try again. | `categories.update`, `locations.update`, `products.create`, `products.update`, `stores.update` |
| `PHOTO_NOT_FOUND` | A photo of the gallery changed in the meantime. Reload the page. | `details.problems` of `PATCH_REJECTED` |
| `PICKUP_NEEDS_PLACE` | Customers collect orders only at a location with an address and opening hours. | `locations.update` |
| `PRICE_ALREADY_EXISTS` | A price changed in the meantime. Reload the page. | `products.create`, `products.update` |
| `PRICE_NOT_FOUND` | A price changed in the meantime. Reload the page. | `details.problems` of `PATCH_REJECTED` |
| `PRICE_SORT_WITHOUT_STORE` | Choose a store to sort by price. | `products.list`, `products.facets` |
| `PRODUCT_CATEGORY_NOT_FOUND` | The category picked no longer exists. Reload the page. | `products.create`, `products.update` |
| `PRODUCT_COLLECTION_NOT_FOUND` | A collection picked no longer exists. Reload the page. | `products.create`, `products.updateMany`, `products.update` |
| `PRODUCT_IMAGE_IN_USE` | A variant still shows this image: take it off the variant first. | `products.update` |
| `PRODUCT_IMAGE_NOT_FOUND` | An image of this product no longer exists. Reload the page. | `details.problems` of `PATCH_REJECTED` |
| `PRODUCT_IN_BUNDLE` | Packs hold this product: take it out of them, or archive or unpublish them first. | `products.delete`, `products.update` |
| `PRODUCT_LIMIT` | The Free plan includes a limited number of products; packs, drafts and archived products count too. Delete one, or have an owner choose Pro or Max in Settings › Organization. What is already there keeps selling. | `products.create`, `products.update` |
| `PRODUCT_NAME_ALREADY_EXISTS` | Another product already has this name, or one that gives the same web address: spaces, apostrophes, dots and hyphens all count as one hyphen in it. | `products.create`, `products.updateMany`, `products.update` |
| `PRODUCT_NOT_FOUND` | This product no longer exists. | `products.picks`, `products.get`, `products.bySlug`, `products.create`, `products.delete`, `products.update`, `stores.update` |
| `PRODUCT_RESERVED` | Pending orders reserve this product: it can be deleted once they are paid or cancelled. | `products.delete` |
| `PRODUCT_STOCK_NOT_FOUND` | A stock of this product no longer exists. Reload the page. | `details.problems` of `PATCH_REJECTED` |
| `PRODUCT_STOCK_SHARED` | Another product draws from a stock of this one: move that stock to Shared Stocks before deleting the product. | `products.delete` |
| `PRODUCT_VARIANT_NOT_FOUND` | A variant of this product no longer exists. Reload the page. | `details.problems` of `PATCH_REJECTED` |
| `PUBLISH_IMAGE_REQUIRED` | To publish it, add an image first, or keep it as a draft. | `products.create`, `products.update` |
| `PUBLISH_PRICE_REQUIRED` | To publish it, give a variant a price greater than 0 in a store or, if it is not a pack, put it in one first. | `products.create`, `products.update` |
| `PUBLISH_VARIANTS_INDISTINCT` | To publish it, tell its variants apart by an attribute value, or keep a single variant. | `products.create`, `products.update` |
| `READY_STOCK_LINKED` | This stock holds ready-made packs: only its own pack sells from it. | `products.create` |
| `SHARED_PRICE_CONFLICT` | These stores share their prices: a variant has one price in all of them. | `products.create` |
| `SHIPPING_CURRENCY_MISMATCH` | The shipping rates changed in the meantime. Reload the page and try again. | `stores.update` |
| `SHIPPING_RATE_EXISTS` | The shipping rates changed in the meantime. Reload the page and try again. | `stores.update` |
| `SIGN_IN_CANCELLED` | The sign-in with Rechop was cancelled. | `signIn.finish`, `signIn.refresh` |
| `SIGN_IN_ENDED` | Your session has ended. Sign in with Rechop again. | `signIn.finish`, `signIn.refresh` |
| `SIGN_IN_EXPIRED` | This sign-in expired. Start again. | `signIn.finish`, `signIn.refresh` |
| `SIGN_IN_REQUIRED` | Your session has ended. Sign in with Rechop again. | any call |
| `SITE_NOT_ACCEPTED` | Rechop does not accept this site. An owner must check its connection on Settings › Team. | `signIn.finish`, `signIn.refresh` |
| `SITE_SIGN_IN_UNAVAILABLE` | Rechop could not check your session. Try again in a moment. | any call |
| `STOCK_IN_BUNDLE` | A pack holds this stock: take it out of the pack before deleting it. | `products.delete`, `products.update` |
| `STOCK_IN_USE` | Variants draw from this stock: unlink them before deleting it. | `products.update` |
| `STOCK_LIMIT_EXCEEDED` | This quantity is above what a stock can hold. | `products.update` |
| `STOCK_NAME_ALREADY_EXISTS` | Another stock already has this name. | `products.create`, `products.update` |
| `STOCK_NOT_FOUND` | A stock of this product no longer exists. Reload the page. | `products.create` |
| `STOCK_RESERVED` | Orders not yet shipped reserve this stock: it can be deleted once they are shipped or cancelled. | `products.create`, `products.delete`, `products.update` |
| `STORE_CURRENCY_MISMATCH` | A store sells in the currency of its prices: pick prices in the same currency. | `stores.update` |
| `STORE_LOCALE_IS_DEFAULT` | The default language of a store cannot be removed: pick another default first. | `stores.update` |
| `STORE_NOT_FOUND` | This store no longer exists. Reload the page. | `products.picks`, `products.create`, `products.list`, `products.count`, `products.facets`, `products.update`, `stores.get`, `stores.update` |
| `STORE_PRICES_SELL_PUBLISHED` | Some published products are priced in this store alone: price them in another store, or unpublish them first. | `stores.update` |
| `STORE_SITE_LIMIT` | This store has reached its limit of websites: remove one first. | `stores.update` |
| `TAX_RATE_REQUIRED` | Choose the VAT rate of this product. | `products.update` |
| `TOO_MANY_REQUESTS` | Too many requests in a short time. Try again in a few seconds. | any call |
| `TRANSLATION_ALREADY_EXISTS` | The translations changed in the meantime. Reload the page. | `categories.update`, `products.update`, `stores.update` |
| `TRANSLATION_LOCALE_NOT_FOUND` | This language no longer exists. Reload the page. | `categories.create`, `products.create` |
| `TRANSLATION_MISSING` | The translations changed in the meantime. Reload the page. | `categories.create`, `products.create` |
| `TRANSLATION_NOT_FOUND` | The translations changed in the meantime. Reload the page. | `details.problems` of `PATCH_REJECTED` |
| `TRANSLATION_REQUIRED` | The translations changed in the meantime. Reload the page. | `categories.create`, `categories.update`, `products.create`, `products.update` |
| `TWO_FACTOR_SETUP_REQUIRED` | Turn on two-factor authentication in your Rechop account, then come back. | any call |
| `UNEXPECTED_ANSWER` | Something went wrong. Try again in a moment. | any call |
| `UPLOAD_FAILED` | The images could not be saved. Try again in a moment. | `categories.create`, `categories.update`, `products.create`, `products.update`, `stores.update` |
| `VARIANTS_VALIDATION_FAILED` | The variants do not fit together: check their attribute values. | `products.create`, `products.update` |
| `VARIANT_ATTRIBUTES_MISMATCH` | Every variant varies by the same attributes. | `products.create`, `products.update` |
| `VARIANT_ATTRIBUTE_VALUE_NOT_FOUND` | An attribute value picked no longer exists. Reload the page. | `products.create`, `products.update` |
| `VARIANT_COUNT_OUT_OF_RANGE` | A product has at least 1 variant, and no more than its attribute values allow. | `products.create`, `products.update` |
| `VARIANT_IMAGE_EXISTS` | The images a variant shows have changed since. Reload the page. | `products.update` |
| `VARIANT_IMAGE_NOT_FOUND` | The images a variant shows have changed since. Reload the page. | `details.problems` of `PATCH_REJECTED` |
| `VARIANT_IMAGE_UNKNOWN` | An image of this product no longer exists. Reload the page. | `details.problems` of `PATCH_REJECTED` |
| `VARIANT_IN_BUNDLE` | A pack holds this variant: take it out of the pack before deleting it. | `products.delete`, `products.update` |
| `VARIANT_KIND_MISMATCH` | These variants do not match the kind of the product, single or pack. | `products.update` |
| `VARIANT_RESERVED` | Pending orders reserve this variant: it can change or be deleted once they are paid or cancelled. | `products.create`, `products.update` |
| `VARIANT_SKU_ALREADY_EXISTS` | Another variant already has this SKU. | `products.create`, `products.update` |
| `VERSION_CONFLICT` | Someone changed this in the meantime. Reload the page and try again. | `categories.update`, `locations.update`, `products.create`, `products.update`, `stores.update` |
| `validation` | Something you typed is not valid. Check the form. | `inventories.assembly`, `categories.list`, `categories.get`, `categories.create`, `categories.delete`, `categories.update`, `collections.get`, `products.components`, `inventories.list`, `inventories.facets`, `inventories.get`, `inventories.levels`, `inventories.products`, `locations.get`, `locations.update`, `products.picks`, `products.get`, `products.bySlug`, `products.create`, `products.delete`, `products.list`, `products.count`, `products.facets`, `products.updateMany`, `products.update`, `stores.get`, `stores.update` |

<!-- /codes -->

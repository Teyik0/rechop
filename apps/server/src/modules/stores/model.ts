import type { UnwrapSchema } from "elysia";

import { listResult } from "../legal/model";
import {
  localeCode,
  localized,
  MAX_LOCALES,
  translation,
  translationEdits,
  translationList,
} from "../locales/model";
import { MAX_LOCATION_NAME, MAX_LOCATIONS } from "../locations/constants";
import { amount, currency } from "../price-lists/model";
import {
  imageFile,
  imageLink,
  imageUrl,
  oneSource,
  oneSourceMessage,
  repeated,
  t,
  uuid,
} from "../shared";
import {
  ASSORTMENTS,
  CONTACT_EMAIL,
  COUNTRIES,
  LAUNCH_DOERS,
  LAUNCH_STEPS,
  MAX_ASSORTMENT_EDITS,
  MAX_CAPTION,
  MAX_DELIVERY_DAYS,
  MAX_EMAIL_LENGTH,
  MAX_GALLERY_PHOTOS,
  MAX_HOST_LENGTH,
  MAX_STORE_NAME,
  MAX_STORE_SITES,
  STORE_HANDLE,
  STORE_HOST,
} from "./constants";

export const handle = t.String({
  pattern: STORE_HANDLE.source,
  maxLength: 63,
  description: "One DNS label: lowercase letters, digits and inner hyphens.",
});

export const host = t.String({
  pattern: STORE_HOST.source,
  maxLength: MAX_HOST_LENGTH,
  description:
    "A domain as browsers send it in Host: lowercase, with its port if any.",
});

export const storeName = t.String({ minLength: 1, maxLength: MAX_STORE_NAME });

export const emailAddress = t.String({
  format: "email",
  pattern: CONTACT_EMAIL.source,
  maxLength: MAX_EMAIL_LENGTH,
  error: "Enter an email address, such as hello@example.com.",
});

export const contactForm = t.ObjectClosed({ contactEmail: emailAddress });

const contactEmail = t.Nullable(emailAddress, {
  description:
    "Where the store's customers write about an order: the reply address of its order emails, shown at their bottom. Null: they reply to the email of the merchant's business, or to nobody until it is filled in.",
});

export const assortment = t.UnionEnum(ASSORTMENTS, {
  description:
    "ALL: the store sells every product its price list prices, except the ones removed from it. SELECTED: it sells only the products added to it, and a new product stays out until added.",
});
export type assortment = UnwrapSchema<typeof assortment>;

export const storeParams = t.Object({ storeId: uuid });
export type storeParams = UnwrapSchema<typeof storeParams>;

export const hostParams = t.Object({ host });
export type hostParams = UnwrapSchema<typeof hostParams>;

export const servedLocale = t.ObjectClosed({
  code: localeCode,
  isDefault: t.Boolean(),
});
export type servedLocale = UnwrapSchema<typeof servedLocale>;

export const locales = t.Array(servedLocale, {
  minItems: 1,
  maxItems: MAX_LOCALES,
});

export const country = t.UnionEnum(COUNTRIES, {
  description: "ISO 3166-1 alpha-2 code, such as FR or GB.",
});
export type country = UnwrapSchema<typeof country>;

export const maxDays = t.Integer({
  minimum: 1,
  maximum: MAX_DELIVERY_DAYS,
  description:
    "How long delivery takes at most, in calendar days from the order to the customer's door. Customers read it before they pay and in their confirmation email, and it binds the merchant.",
});

export const shippingRate = t.ObjectClosed({ country, amount, maxDays });
export type shippingRate = UnwrapSchema<typeof shippingRate>;

const shipping = t.Array(shippingRate, {
  maxItems: COUNTRIES.length,
  description:
    "The countries the store ships to, each with its flat rate per order, whatever the number of parcels, and its longest delivery time. Empty: the store ships nowhere, so it sells only to customers who collect their order.",
});

const repeatedCountry = (countries: country[]) => {
  const twice = repeated(countries);
  return twice ? `Country ${twice} is sent more than once: send it once.` : "";
};

const shippingRates = t.Refine(
  shipping,
  (rates) => !repeatedCountry(rates.map((rate) => rate.country)),
  (rates) => repeatedCountry(rates.map((rate) => rate.country)),
);

export interface shippingEdits {
  create?: shippingRate[];
  delete?: country[];
  update?: shippingRate[];
}

const rateEdits = t.Operations(
  {
    create: t.OptionalArray(shippingRate, COUNTRIES.length),
    update: t.OptionalArray(shippingRate, COUNTRIES.length),
    delete: t.OptionalArray(country, COUNTRIES.length),
  },
  (sent) => {
    const {
      create = [],
      update = [],
      delete: removed = [],
    } = sent as shippingEdits;
    return repeatedCountry([
      ...[...create, ...update].map((rate) => rate.country),
      ...removed,
    ]);
  },
  "Each country at most once across create, update and delete: create the rate of a country the store does not ship to yet, update or delete one it has.",
);

export const siteProof = t.ObjectClosed({
  name: t.String({ description: "The TXT record's name: _rechop.<domain>." }),
  value: t.String({ description: "Its value, exactly." }),
});
export type siteProof = UnwrapSchema<typeof siteProof>;

export const storeSite = t.ObjectClosed({
  host,
  verified: t.Boolean({
    description:
      "Proven by its TXT record. Any website may read the store's public routes: the proof is what will let this one take the customers back after they pay.",
  }),
  proof: t.Nullable(siteProof, {
    description:
      "While the domain is not proven: the TXT record to add at its DNS host, then verify_store_site. Null once proven.",
  }),
});
export type storeSite = UnwrapSchema<typeof storeSite>;

export const siteParams = t.Object({ storeId: uuid, host });
export type siteParams = UnwrapSchema<typeof siteParams>;

export const hostResult = t.ObjectClosed({
  id: uuid,
  name: storeName,
  contactEmail,
  currency,
  locales,
  shipping,
  freeShippingFrom: t.Nullable(
    t.Integer({
      minimum: 0,
      description:
        "The cart amount, after discounts, from which an automatic discount ships every order for free; null without one.",
    }),
  ),
  googleSignIn: t.Boolean({
    description:
      "Whether customers can sign in with Google here: false on a preview, where a site hides its button.",
  }),
  mcpUrl: t.Nullable(
    t.String({
      format: "uri",
      description:
        "The address of this shop's MCP server, where an AI assistant buys for its customer without an account: on the domain Rechop added last for this store, null while it serves none.",
    }),
  ),
});
export type hostResult = UnwrapSchema<typeof hostResult>;

const SOLD_LOCATIONS =
  "The locations whose stock the store sells, by priority. An order leaves from the first one that holds all of it. Otherwise checkout aims for few split lines, then few locations: step by step, it takes the locations the order already uses, then the one that fits the most whole lines when they are placed one after the other, priority deciding a tie. Another choice could sometimes fit more, so it does not guarantee the fewest. A line is split when no location still holds it whole once the other lines are served.";

export const caption = t.String({
  pattern: "\\S",
  maxLength: MAX_CAPTION,
  description:
    "What the photo shows, in this language, for those who do not see it.",
});

const photoPosition = t.Integer({
  minimum: 0,
  maximum: MAX_GALLERY_PHOTOS - 1,
  description: "Its place in the gallery, from 0.",
});

export const galleryPhoto = t.ObjectClosed({
  id: uuid,
  position: photoPosition,
  url: imageUrl,
  caption: localized(caption, 0),
});
export type galleryPhoto = UnwrapSchema<typeof galleryPhoto>;

const photoText = translation({ caption });
const newPhoto = {
  position: photoPosition,
  translations: t.Optional(translationList(photoText)),
};

export const galleryEdits = t.CrudOperations(
  "Photo",
  t.Union([
    t.ObjectClosed({ ...newPhoto, file: imageFile }),
    t.ObjectClosed({ ...newPhoto, url: imageLink }),
  ]),
  t.Refine(
    t.Edit({
      file: t.Optional(imageFile),
      url: t.Optional(imageLink),
      position: t.Optional(photoPosition),
      translations: t.Optional(translationEdits(photoText, photoText)),
    }),
    oneSource,
    oneSourceMessage,
  ),
  MAX_GALLERY_PHOTOS,
);
export type galleryEdits = UnwrapSchema<typeof galleryEdits>;

export const publicPhoto = t.ObjectClosed({
  id: uuid,
  caption: t.Nullable(t.String(), {
    description:
      "What the photo shows, in the language asked, to use as its alt text. Null when it has none: show the photo as decorative (an empty alt).",
  }),
  urlThumb: imageUrl,
  urlMedium: imageUrl,
  urlLarge: imageUrl,
});
export type publicPhoto = UnwrapSchema<typeof publicPhoto>;

export const publicGallery = t.Array(publicPhoto, {
  maxItems: MAX_GALLERY_PHOTOS,
});

export const storeResult = t.ObjectClosed({
  id: uuid,
  handle,
  name: storeName,
  contactEmail,
  currency,
  sharesPricesWith: t.ArrayUnbounded(uuid, {
    description:
      "The other stores that sell at this store's prices: a price set in one is set in all of them.",
  }),
  assortment,
  exceptions: t.Integer({
    description:
      "How many products the assortment lists: the ones removed from the store when it is ALL, the only ones the store sells when it is SELECTED.",
  }),
  locations: t.Array(uuid, {
    maxItems: MAX_LOCATIONS,
    description: SOLD_LOCATIONS,
  }),
  locales,
  shipping,
  domains: t.ArrayUnbounded(host, {
    description:
      "The domains the platform serves the store on, with its own storefront.",
  }),
  sites: t.Array(storeSite, {
    maxItems: MAX_STORE_SITES,
    description:
      "The merchant's own websites, hosted elsewhere, with whether the domain of each is proven.",
  }),
  gallery: t.Array(galleryPhoto, {
    maxItems: MAX_GALLERY_PHOTOS,
    description:
      "The photos of the store, in the order its site shows them, each with its caption by language.",
  }),
  version: t.Integer({
    description:
      "Changes with every update of the store, but not when one of its sites is verified: send it back as x-version to update the store.",
  }),
  createdAt: t.Date(),
  updatedAt: t.Date(),
});
export type storeResult = UnwrapSchema<typeof storeResult>;

export const storeListItem = t.Omit(storeResult, ["exceptions", "gallery"]);
export type storeListItem = UnwrapSchema<typeof storeListItem>;

export const storeList = t.ArrayUnbounded(storeListItem);

const servedLocales = t.Array(localeCode, {
  minItems: 1,
  maxItems: MAX_LOCALES,
  uniqueItems: true,
});

export const storePrices = t.Union(
  [
    t.ObjectClosed({
      shareWith: t.String({
        format: "uuid",
        description:
          "Sell at this store's prices, in its currency: a price set in one is set in both.",
      }),
    }),
    t.ObjectClosed({
      copyFrom: t.Optional(
        t.String({
          format: "uuid",
          description:
            "Start from a copy of this store's prices, in its currency; this store itself to stop sharing and keep its prices. Omitted: start with no prices, so the store sells nothing until its variants are priced.",
        }),
      ),
    }),
  ],
  {
    description:
      "Where the store's prices come from: shared with another store, or its own, copied or empty.",
  },
);
export type storePrices = UnwrapSchema<typeof storePrices>;

export const newLocation = t.String({
  minLength: 1,
  maxLength: MAX_LOCATION_NAME,
  description:
    "The name of a location to create with the store, which sells its stock before that of the others. It holds nothing yet.",
});

export const soldLocations = t.Array(uuid, {
  maxItems: MAX_LOCATIONS,
  uniqueItems: true,
  description:
    "The existing locations whose stock the store sells, by priority.",
});

export const storeLocations = t.Array(uuid, {
  minItems: 1,
  maxItems: MAX_LOCATIONS,
  uniqueItems: true,
  description: `The whole list, replaced at once. ${SOLD_LOCATIONS}`,
});

const postProblem = ({
  defaultLocale,
  locales: served,
  locations,
  newLocation: added,
}: {
  defaultLocale: string;
  locales: string[];
  locations?: string[];
  newLocation?: string;
}) => {
  if (!served.includes(defaultLocale)) {
    return "defaultLocale must be one of locales.";
  }
  return locations?.length === 0 && !added
    ? "A store sells from at least one location: send its id in locations, or newLocation."
    : "";
};

export const postBody = t.Refine(
  t.ObjectClosed({
    name: storeName,
    handle,
    locales: servedLocales,
    defaultLocale: localeCode,
    currency,
    prices: t.Optional(storePrices),
    assortment: t.Optional(assortment),
    locations: t.Optional(soldLocations),
    newLocation: t.Optional(newLocation),
    shipping: t.Optional(shippingRates),
  }),
  (body) => !postProblem(body),
  postProblem,
);
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.ObjectClosed({
  name: t.Optional(storeName),
  contactEmail: t.Optional(contactEmail),
  currency: t.Optional(currency),
  prices: t.Optional(storePrices),
  defaultLocale: t.Optional(localeCode),
  locales: t.Optional(t.References("Language", MAX_LOCALES, localeCode)),
  assortment: t.Optional(assortment),
  locations: t.Optional(storeLocations),
  products: t.Optional(t.References("Product", MAX_ASSORTMENT_EDITS)),
  shipping: t.Optional(rateEdits),
  sites: t.Optional(t.References("Site", MAX_STORE_SITES, host)),
  gallery: t.Optional(galleryEdits),
});
export type patchBody = UnwrapSchema<typeof patchBody>;

export const launchStep = t.ObjectClosed({
  what: t.UnionEnum(LAUNCH_STEPS, {
    description:
      "PRODUCT: the store sells a published product. PRICE: one of them has a price in the store's prices. DELIVERY: the store ships to a country, or offers pickup at one of its locations, open in the next 7 days (for a business that charges VAT, a store ships only while all its locations are in mainland France or Monaco, and offers pickup only there; until an owner says which business sells, it counts as exempt, so saving one that charges VAT can bring this step back). SELLER: an owner said which business sells, one Rechop can sell for. TEXTS: the terms of sale and the privacy policy are published in every language the store serves (missingTexts). PAYMENTS: the merchant's Stripe account is active. SITE: one of the merchant's own sites is proven for the store (verify_store_site), or the platform serves the store on a domain.",
  }),
  done: t.Boolean(),
  who: t.UnionEnum(LAUNCH_DOERS, {
    description:
      "agent: you can do it with the tools; person: only an owner of the merchant can, on the screen at url.",
  }),
  url: t.String({ description: "The dashboard screen of this step." }),
});
export type launchStep = UnwrapSchema<typeof launchStep>;

export const launch = t.ObjectClosed({
  ready: t.Boolean({
    description:
      "Every step is done: a customer can pay, in every language the store serves, on its proven sites without an account, or on the domain the platform serves it on. Stock aside: a product sold out is still refused.",
  }),
  steps: t.Array(launchStep, { maxItems: LAUNCH_STEPS.length }),
  missingTexts: listResult.properties.missing,
});
export type launch = UnwrapSchema<typeof launch>;

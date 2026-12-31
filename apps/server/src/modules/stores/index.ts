import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { imageCleanupPlugin } from "@rechop/server/plugins/image.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia } from "elysia";

import { shopCategory } from "../categories/helpers/queries";
import * as CategoryModel from "../categories/model";
import { categoryService } from "../categories/service";
import { TAKE_MAX } from "../constants";
import { readFormNull } from "../form-body";
import { resolveCategory } from "../locales/resolve";
import * as LocationModel from "../locations/model";
import { locationService } from "../locations/service";
import { mcpPlugin } from "../mcp/tools";
import { publicItem, shopPick } from "../products/helpers/public";
import * as ProductModel from "../products/model";
import { productService } from "../products/service";
import { t, uuid, versionHeaders } from "../shared";
import * as StoreModel from "./model";
import { storePlugin } from "./plugin";
import { storeService } from "./service";

const productParams = t.Object({ storeId: uuid, id: uuid });

const count = t.Integer({ minimum: 0 });

const PUBLISHED = { status: "PUBLISHED" } as const;

const adminRouter = new Elysia({
  normalize: false,
  name: "stores-admin",
  prefix: "/stores",
  tags: ["Stores"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(imageCleanupPlugin)
  .use(furinInvalidate())
  .use(mcpPlugin)
  .get(
    "/",
    {
      member: ["catalog", "gallery"],
      response: { 200: StoreModel.storeList },
      mcp: {
        name: "list_stores",
        description:
          "List the organization's stores with the languages each one serves (its default first), its currency and the stores it shares its prices with, its assortment mode, the locations whose stock it sells (locations, by priority), the countries it ships to with the rate and the longest delivery time of each (shipping), the address its customers reply to (contactEmail), the domains the platform serves it on, and the merchant's own sites with whether each is proven, and its version, to send as x-version to update_store.",
      },
    },
    async ({ organizationId }) => await storeService.list({ organizationId }),
  )
  .post(
    "/",
    {
      member: true,
      body: StoreModel.postBody,
      response: { 201: StoreModel.storeResult },
      mcp: {
        name: "create_store",
        description:
          'Create a store, which only an owner can do. handle is its unique name across the platform (lowercase letters, digits and inner hyphens): it can never be changed, so have the user confirm it. locales are the live languages it serves (list_languages), defaultLocale one of them. prices: { shareWith: storeId } sells at the prices of another store in the same currency, and a price set in one is then set in both; { copyFrom: storeId } starts from a copy of them; omitted, it has no prices and sells nothing until its variants are priced. assortment: ALL (default) sells every priced product, SELECTED only the ones added with update_store. Ask where its stock is, then send locations, the ids of the ones that exist (list_locations) by priority, newLocation, the name of one to create with the store, empty until stock is moved there (transfer_stock), or both. Everything is created together, or nothing. A store that shares a location sells the same units as the others there. Without any, it sells from the first location. It sells nothing until it ships to a country: shipping: [{ country, amount, maxDays }], with amount in the smallest unit of its currency and maxDays the longest delivery time in calendar days from the order, which binds the merchant: ask for it. Example: { name: "Épices Suisse", handle: "epices-suisse", locales: ["fr"], defaultLocale: "fr", currency: "CHF", newLocation: "Boutique Genève" }. Then get_launch_status says what the store still needs before it can sell.',
      },
    },
    async ({ body, invalidate, organizationId, role }) => {
      const outcome = await storeService.post({
        ...body,
        organizationId,
        role,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/stores");
        invalidate("/stores/:storeId");
        invalidate("/products");
        invalidate("/products/facets");
        invalidate("/stores/:storeId/products");
        invalidate("/locations");
        if (body.newLocation) {
          invalidate("/inventories/:id/levels");
        }
      }
      return outcome;
    },
  )
  .get(
    "/:storeId",
    {
      member: ["catalog", "gallery"],
      params: StoreModel.storeParams,
      response: { 200: StoreModel.storeResult },
      mcp: {
        name: "get_store",
        description:
          "Return one store by id, with its gallery: the photos its site shows, in order, each with its id, its image (url) and its caption by language. Read it before changing the gallery with update_store. Use after list_stores.",
      },
    },
    async ({ params, organizationId }) =>
      await storeService.get({ ...params, organizationId }),
  )
  .get(
    "/:storeId/launch",
    {
      member: true,
      params: StoreModel.storeParams,
      response: { 200: StoreModel.launch },
      mcp: {
        name: "get_launch_status",
        description:
          "What is left before a store can sell, step by step, in this order: PRODUCT, PRICE, DELIVERY, SELLER, TEXTS, PAYMENTS, SITE. Read it after signing in and after each step. Do the steps whose who is agent with the tools (create_product and update_product; update_store or update_location, once the user told you the delivery time; update_store then verify_store_site, once the user added the TXT record at their DNS host); for the ones whose who is person, give the user the url, tell them what to do there, and wait. missingTexts says which text is missing in which language. ready is true once every step is done: a customer can then pay in every language the store serves, with or without an account, on the merchant's proven sites and on the domain the platform serves the store on; stock aside. A step left refuses every checkout, except TEXTS, which refuses only the languages of missingTexts, and SITE, which still lets a checkout without an account through from pages on http://localhost, so you can try the site you build before it is online.",
      },
    },
    async ({ params, organizationId }) =>
      await storeService.launch({ ...params, organizationId }),
  )
  .patch(
    "/:storeId",
    {
      member: "gallery",
      params: StoreModel.storeParams,
      body: StoreModel.patchBody,
      transform: readFormNull("contactEmail"),
      imageCleanup: true,
      headers: versionHeaders,
      response: { 200: StoreModel.storeResult },
      mcp: {
        name: "update_store",
        description:
          "Change a store: its name, the live languages it serves (locales: { add: [code], remove: [code] }) and its default language (defaultLocale, one it serves), its currency and where its prices come from (prices), and what it sells among the products its prices cover. prices: { shareWith: storeId } sells at the prices of another store in the same currency, and a price set in one is then set in both; { copyFrom: storeId } gives the store its own prices, starting from a copy of that store's (its own id to stop sharing and keep its prices); {} gives it its own empty prices, so it sells nothing until its variants are priced. A new currency needs prices in the same call. products: { add: [productId], remove: [productId] } adds products to the store or removes them from it, up to 1000 ids a call, and assortment says what happens to the others: ALL sells every product, new ones included, except the removed ones; SELECTED sells only the added ones. Changing assortment starts over, ALL from every product and SELECTED from none, before the same call adds or removes. locations is the whole ordered list of the locations whose stock the store sells (ids from list_locations, at least one): read the current one with list_stores and send it back with the change, a new location last unless the user says otherwise. It applies at once, to this store only; orders already placed keep the location they leave from. An order leaves from the first location that holds all of it, otherwise from a few of them, their order deciding a tie. Warn the user when every location sent has holdsStock false: the products that count their stock would show as sold out. shipping: { create: [{ country, amount, maxDays }], update: [{ country, amount, maxDays }], delete: [country] } sets the countries the store ships to, by ISO code such as FR, each with a flat rate per order in the smallest unit of the currency of the store, and the longest delivery time in calendar days from the order, which customers read before they pay and which binds the merchant: ask for it, and send both in an update; a new currency needs every rate kept updated in the same call. Free shipping above an amount is not a rate but an automatic FREE_SHIPPING discount (create_discount). contactEmail is the address the customers of the store reply to: it goes on its order emails, as reply address and at their bottom; null removes it, and replies then go to the email of the merchant's business (get_seller). The default language cannot be removed: make another one the default in the same call. sites: { add: [domain], remove: [domain] } lists the merchant's own websites, hosted elsewhere, such as shop.example.com (no scheme, no port, not a platform domain), up to 10: each answers with the TXT record to add at its DNS host, then verify_store_site proves it. Any website may already read the store's public routes (catalog, profile, legal notice, quote); the proof is what lets a site sell: a checkout is refused (RETURN_URL_NOT_ALLOWED) when its pages are on a domain not proven for this store. gallery: { create: [{ url, position, translations: [{ locale, caption }] }], update: [{ id, position, url, translations: { create, update, delete } }], delete: [id] } edits the photos its site shows, up to 100: read them with get_store first. Positions run from 0 without a gap once the call is applied, so move the others in the same call. url is a public https address the server copies. A caption says what the photo shows, in any language of the organization, served or not; without one, screen readers skip the photo. You cannot see the photos: ask the user what they show, never guess. Pass x-version: the store's version from list_stores; a stale version is rejected with the current one, and a call that changes nothing keeps it. Example: { prices: { copyFrom: \"<this store id>\" } }. A shipping rate or a proven site does the DELIVERY or SITE step of get_launch_status.",
      },
    },
    async ({ params, body, headers, invalidate, organizationId }) => {
      invalidate("/stores");
      invalidate("/stores/:storeId");
      invalidate("/products");
      invalidate("/products/facets");
      invalidate("/stores/:storeId/products");
      invalidate("/locations");
      return await storeService.patch({
        ...params,
        ...body,
        expectedVersion: headers["x-version"],
        organizationId,
      });
    },
  )
  .post(
    "/:storeId/sites/:host/verify",
    {
      member: true,
      params: StoreModel.siteParams,
      response: { 200: StoreModel.storeResult },
      mcp: {
        name: "verify_store_site",
        destructive: true,
        description:
          "Prove a site the store lists (sites in update_store) by reading its TXT record over public DNS: it shows the domain is the merchant's. Without the record yet, answers SITE_NOT_PROVEN with the record to add; a DNS change can take up to an hour to show. Once proven, the SITE step of get_launch_status is done. Proving a domain another store had proven takes it from that store.",
      },
    },
    async ({ params, invalidate, organizationId }) => {
      invalidate("/stores");
      invalidate("/stores/:storeId");
      return await storeService.verifySite({ ...params, organizationId });
    },
  );

const storefrontRouter = new Elysia({
  normalize: false,
  name: "storefront",
  prefix: "/stores",
  tags: ["Storefront"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(storePlugin)
  .use(mcpPlugin)
  .get(
    "/host/:host",
    {
      params: StoreModel.hostParams,
      response: { 200: StoreModel.hostResult },
    },
    async ({ params }) => await storeService.byHost(params),
  )
  .get(
    "/:storeId/profile",
    {
      liveStore: true,
      anySite: true,
      response: { 200: StoreModel.hostResult },
      mcp: {
        name: "get_shop",
        audience: ["shop"],
        description:
          "This shop: its name, its currency, the languages it serves (pass the default one's code as locale to the catalog and cart tools, unless the user speaks another one it serves), the countries it ships to with the rate of each, the amount from which shipping is free, and its contact email.",
      },
    },
    async ({ shop }) => await storeService.profile(shop),
  )
  .get(
    "/:storeId/locations",
    {
      liveStore: true,
      anySite: true,
      response: { 200: LocationModel.publicLocations },
      mcp: {
        name: "list_locations",
        audience: ["shop"],
        description:
          "List the places of this shop a customer can visit: name, address, weekly opening hours in the time zone of the place, the current and coming exceptions, such as holidays, and pickup, set where a customer can collect an order (within how many hours it is ready, and how). An exception replaces the weekly hours from startsOn to endsOn, both included, and empty ranges mean closed. Online orders stay open while a place is closed.",
      },
    },
    async ({ shop }) => await locationService.published(shop),
  )
  .get(
    "/:storeId/gallery",
    {
      storeLocale: true,
      anySite: true,
      response: { 200: StoreModel.publicGallery },
      detail: {
        operationId: "list_photos",
        description: "The photos of the store, in the order to show them.",
      },
    },
    async ({ query: { locale }, shop }) =>
      await storeService.gallery(shop, locale),
  )
  .get(
    "/:storeId/products",
    {
      storeLocale: true,
      anySite: true,
      query: ProductModel.publicQuery,
      response: {
        200: t.Array(ProductModel.publicListItem, { maxItems: TAKE_MAX }),
      },
      mcp: {
        name: "list_products",
        audience: ["shop"],
        description:
          'List the products this shop sells. Use for product search and ranking; use get_product only with an id from it. Prices are in the smallest unit of the shop\'s currency, such as cents. Example: { locale: "fr", take: 5 }.',
      },
    },
    async ({ query, shop }) => {
      const products = await productService.get({
        ...query,
        ...PUBLISHED,
        shelf: shop,
        organizationId: shop.organizationId,
      });
      return products instanceof Error ? products : products.map(publicItem);
    },
  )
  .get(
    "/:storeId/products/count",
    {
      liveStore: true,
      anySite: true,
      response: { 200: count },
      detail: {
        operationId: "count_shop_products",
        description: "How many products this shop sells.",
      },
    },
    async ({ shop }) =>
      await productService.count({
        ...PUBLISHED,
        shelf: shop,
        organizationId: shop.organizationId,
      }),
  )
  .get(
    "/:storeId/products/slug/:slug",
    {
      storeLocale: true,
      anySite: true,
      params: t.Object({ storeId: uuid, slug: t.String({ minLength: 1 }) }),
      response: { 200: ProductModel.publicProductResult },
      mcp: {
        name: "get_product_by_slug",
        audience: ["shop"],
        description:
          "Return one product by its URL slug. A slug of another language finds the same product, served in the requested locale.",
      },
    },
    async ({ params: { slug }, query: { locale }, shop }) =>
      await productService.shopProduct({
        key: { slug },
        locale,
        store: shop,
        organizationId: shop.organizationId,
      }),
  )
  .get(
    "/:storeId/products/:id",
    {
      storeLocale: true,
      anySite: true,
      params: productParams,
      response: { 200: ProductModel.publicProductResult },
      mcp: {
        name: "get_product",
        audience: ["shop"],
        description: "Return one product by id. Use after list_products.",
      },
    },
    async ({ params: { id }, query: { locale }, shop }) =>
      await productService.shopProduct({
        key: { id },
        locale,
        store: shop,
        organizationId: shop.organizationId,
      }),
  )
  .get(
    "/:storeId/products/:id/picks/:optionId",
    {
      storeLocale: true,
      anySite: true,
      params: t.Object({ storeId: uuid, id: uuid, optionId: uuid }),
      query: ProductModel.picksQuery,
      response: { 200: ProductModel.publicPicksResult },
      mcp: {
        name: "list_option_picks",
        audience: ["shop"],
        description: `Page through every variant a customer may pick in a collection option of a pack, ${ProductModel.MAX_PICKABLE_VARIANTS} at most per page, in the order get_product lists them inline. Pass next back as cursor until it is null.`,
      },
    },
    async ({ params: { id, optionId }, query: { locale, ...page }, shop }) => {
      const picks = await productService.picks({
        id,
        optionId,
        ...page,
        ...PUBLISHED,
        shelf: shop,
        organizationId: shop.organizationId,
      });
      return picks instanceof Error
        ? picks
        : {
            ...picks,
            picks: picks.picks.map((pick) => shopPick(pick, locale, shop.id)),
          };
    },
  )
  .get(
    "/:storeId/categories",
    {
      storeLocale: true,
      anySite: true,
      query: CategoryModel.getQuery,
      response: {
        200: t.Array(CategoryModel.publicCategoryResult, {
          maxItems: TAKE_MAX,
        }),
      },
      detail: {
        operationId: "list_shop_categories",
        description:
          "List the categories of the shop, in the order the merchant chose, to filter list_products by their ids.",
      },
    },
    async ({ query, shop }) => {
      const categories = await categoryService.get({
        ...query,
        organizationId: shop.organizationId,
      });
      return categories instanceof Error
        ? categories
        : categories.map(shopCategory);
    },
  )
  .get(
    "/:storeId/categories/count",
    {
      liveStore: true,
      anySite: true,
      response: { 200: count },
      detail: {
        operationId: "count_shop_categories",
        description: "How many categories the shop has.",
      },
    },
    async ({ shop }) =>
      await categoryService.count({ organizationId: shop.organizationId }),
  )
  .get(
    "/:storeId/categories/:id",
    {
      storeLocale: true,
      anySite: true,
      params: productParams,
      response: { 200: CategoryModel.publicCategoryResult },
      detail: {
        operationId: "get_shop_category",
        description: "Return one category by id.",
      },
    },
    async ({ params: { id }, query: { locale }, shop }) => {
      const category = await categoryService.getById({
        id,
        organizationId: shop.organizationId,
      });
      return category instanceof Error
        ? category
        : shopCategory(resolveCategory(category, locale));
    },
  );

export const storeRouter = new Elysia({ normalize: false, name: "stores" })
  .use(adminRouter)
  .use(storefrontRouter);

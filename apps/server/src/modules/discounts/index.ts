import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia } from "elysia";

import { TAKE_MAX } from "../constants";
import { mcpPlugin } from "../mcp/tools";
import { t, uuidGuard, versionHeaders } from "../shared";
import * as DiscountModel from "./model";
import { discountService } from "./service";

export const discountRouter = new Elysia({
  normalize: false,
  name: "discounts",
  prefix: "/discounts",
  tags: ["Discounts"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(furinInvalidate())
  .use(mcpPlugin)
  .get(
    "/",
    {
      member: true,
      query: DiscountModel.getQuery,
      response: {
        200: t.Array(DiscountModel.discountRow, { maxItems: TAKE_MAX }),
      },
      mcp: {
        name: "list_discounts",
        description:
          "List discounts, newest first, with their state, amounts per currency, stores, codes usage and targets. Filter by state or search a name or code.",
      },
    },
    async ({ query, organizationId }) =>
      await discountService.get({ ...query, organizationId }),
  )
  .get(
    "/facets",
    {
      member: true,
      query: DiscountModel.facetsQuery,
      response: { 200: DiscountModel.facets },
      mcp: {
        name: "discount_facets",
        description:
          "Count discounts by state, plus the paid orders of the last 30 days: redemptions (orders given any promotion, code or automatic), discount given, and revenue of all paid orders, per currency.",
      },
    },
    async ({ query, organizationId }) =>
      await discountService.facets({ ...query, organizationId }),
  )
  .get(
    "/targets",
    {
      member: true,
      query: DiscountModel.targetsQuery,
      response: { 200: t.ArrayUnbounded(DiscountModel.targetResult) },
      mcp: {
        name: "search_discount_targets",
        description:
          "Search the products, variants, categories, collections and stocks a discount can target, by name.",
      },
    },
    async ({ query, organizationId }) =>
      await discountService.targets({ ...query, organizationId }),
  )
  .post(
    "/",
    {
      member: true,
      body: DiscountModel.postBody,
      response: { 201: DiscountModel.discountResult },
      mcp: {
        name: "create_discount",
        description:
          "Create a promotion, named in every enabled language (translations: [{ locale, name }]). A code discount comes with its first code, or generates unique codes; an automatic one (automatic: true) applies without a code and takes no codes. kind PERCENT takes a percent from 1 to 100; AMOUNT takes the value off, and FIXED_PRICE the price of each group of minQuantity (2 or more) targeted items, per currency in amounts: [{ currency, value, minSubtotal }], in its smallest unit such as cents; FREE_SHIPPING takes neither. minSubtotal, the eligible amount needed, works with every kind (0 for none). A discount with amounts applies only in stores that sell in these currencies, and no amount is ever converted: send one entry per currency of list_stores, and ask the user for the amounts they did not give; without amounts it applies in every currency. storeIds limits it to some stores of list_stores; omitted, every store offers it, new ones included. appliesTo ORDER takes no targets, ITEMS needs targets found with search_discount_targets; minQuantity is the number of eligible items needed. kind BUY_GET: percent (100 = free) off getQuantity items of its GET targets for every minQuantity items bought: its BUY targets with appliesTo ITEMS, any item with appliesTo ORDER (no BUY target); each target has role BUY or GET. gift: true adds its single GET variant to the cart, once per order, with percent 100; otherwise the cheapest GET items already in the cart come off. combinable promotions stack with each other, the others never: the cart keeps the best choice. FREE_SHIPPING always adds to the others, whatever combinable says.",
      },
    },
    async ({ body, organizationId, invalidate }) => {
      const outcome = await discountService.post({ ...body, organizationId });
      if (!(outcome instanceof Error)) {
        invalidate("/discounts");
        invalidate("/discounts/facets");
      }
      return outcome;
    },
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      member: true,
      response: { 200: DiscountModel.discountResult },
      mcp: {
        name: "get_discount",
        description:
          "Return one discount with its version, targets, its newest 500 codes and codeCount, reach (variants capped just above 10,000, products null past that cap) and order stats. Use an id from list_discounts; list_discount_codes pages older codes.",
      },
    },
    async ({ params, organizationId }) =>
      await discountService.getById({ ...params, organizationId }),
  )
  .patch(
    "/:id",
    {
      member: true,
      body: DiscountModel.patchBody,
      headers: versionHeaders,
      response: { 200: DiscountModel.discountResult },
      mcp: {
        name: "update_discount",
        description:
          "Replace a discount's rule: an omitted optional field returns to its default. Body: translations ({ create, update, delete } of { locale, name }, optional), kind, percent (PERCENT and BUY_GET only), amounts and storeIds (both required: send back those of get_discount to keep them; storeIds null means every store), appliesTo, combinable, targets (with appliesTo ITEMS; a BUY_GET with appliesTo ORDER needs at least one GET target and takes no BUY target. Each get_discount target { type, role, id } becomes { [type + 'Id']: id, role }, e.g. { variantId, role: 'GET' }), minQuantity, getQuantity and gift (BUY_GET only), oncePerCustomer, active, startsAt, endsAt. Header x-version: the version from get_discount. Codes are managed with add_discount_codes and delete_discount_code; whether a discount is automatic is set at creation and never changes. Past orders keep the amount they were given.",
      },
    },
    async ({ params, body, headers, organizationId, invalidate }) => {
      const outcome = await discountService.patch({
        organizationId,
        ...params,
        ...body,
        expectedVersion: headers["x-version"],
      });
      if (!(outcome instanceof Error)) {
        invalidate("/discounts");
        invalidate("/discounts/facets");
        invalidate("/discounts/:id");
      }
      return outcome;
    },
  )
  .delete(
    "/:id",
    {
      member: true,
      mcp: {
        name: "delete_discount",
        description:
          "Delete a discount no order used. Irreversible. Deactivate a used one instead.",
      },
    },
    async ({ params, organizationId, invalidate }) => {
      const outcome = await discountService.delete({
        ...params,
        organizationId,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/discounts");
        invalidate("/discounts/facets");
      }
      return outcome;
    },
  )
  .get(
    "/:id/codes",
    {
      member: true,
      query: DiscountModel.codesQuery,
      response: {
        200: t.Array(DiscountModel.codeResult, {
          maxItems: DiscountModel.CODES_SHOWN,
        }),
      },
      mcp: {
        name: "list_discount_codes",
        description:
          "List a discount's codes, newest first, up to take (500 at most). Pass after: the last id of a page to get the next one.",
      },
    },
    async ({ params, query, organizationId }) =>
      await discountService.codes({ ...params, ...query, organizationId }),
  )
  .post(
    "/:id/codes",
    {
      member: true,
      body: DiscountModel.codesBody,
      response: { 200: DiscountModel.discountResult },
      mcp: {
        name: "add_discount_codes",
        description:
          "Add one code, or generate count unique random codes: prefix + length characters. usageLimit caps the uses of each code. An automatic discount takes no codes.",
      },
    },
    async ({ params, body, organizationId, invalidate }) => {
      const outcome = await discountService.addCodes({
        ...params,
        ...body,
        organizationId,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/discounts");
        invalidate("/discounts/facets");
        invalidate("/discounts/:id");
      }
      return outcome;
    },
  )
  .delete(
    "/:id/codes/:codeId",
    {
      member: true,
      params: DiscountModel.codeParams,
      response: { 200: DiscountModel.discountResult },
      mcp: {
        name: "delete_discount_code",
        description: "Delete a code no order used. Irreversible.",
      },
    },
    async ({ params, organizationId, invalidate }) => {
      const outcome = await discountService.deleteCode({
        ...params,
        organizationId,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/discounts");
        invalidate("/discounts/facets");
        invalidate("/discounts/:id");
      }
      return outcome;
    },
  );

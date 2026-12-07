import {
  betterAuthPlugin,
  isAdmin,
} from "@spice-world/server/plugins/auth.plugin";
import { cdnPlugin } from "@spice-world/server/plugins/cdn.plugin";
import { drizzleErrorPlugin } from "@spice-world/server/plugins/drizzle.plugin";
import { Elysia, t } from "elysia";

import { localeQuery } from "../locales/model";
import { localePlugin } from "../locales/plugin";
import { mcpPlugin } from "../mcp/tools";
import { uuidGuard } from "../shared";
import { resolveAttribute } from "./helpers/queries";
import * as AttributeModel from "./model";
import { attributeService, attributeValueService } from "./service";
import * as AttributeValueModel from "./value-model";

export const attributeRouter = new Elysia({
  normalize: false,
  name: "attributes",
  prefix: "/attributes",
  tags: ["Attributes"],
})
  .use(drizzleErrorPlugin)
  .use(betterAuthPlugin)
  .use(cdnPlugin)
  .use(localePlugin)
  .use(mcpPlugin)
  .get(
    "/",
    {
      access: "optional",
      cdn: "attributes",
      liveLocale: true,
      query: AttributeModel.getQuery,
      response: {
        200: t.Array(AttributeModel.publicAttributeResult),
      },
      mcp: {
        name: "list_attributes",
        description:
          "List product attributes (such as origin or weight) with their values. Filter by categoryId.",
      },
    },
    async ({ query }) => await attributeService.get(query),
  )
  .post(
    "/",
    {
      access: "admin",
      body: AttributeModel.postBody,
      response: { 201: AttributeModel.attributeResult },
      mcp: {
        name: "create_attribute",
        description:
          'Create an attribute with its values in a category, one translation per language, e.g. { categoryId, translations: [{ locale: "fr", name: "origine" }], values: [{ translations: [{ locale: "fr", name: "inde" }] }] }.',
      },
    },
    async ({ body }) => await attributeService.post(body),
  )
  .get(
    "/count",
    {
      access: "optional",
      cdn: "attributes",
      mcp: { name: "count_attributes", description: "Count attributes." },
    },
    async () => await attributeService.count(),
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      access: "optional",
      cdn: "attribute",
      liveLocale: true,
      query: localeQuery,
      response: {
        200: t.Union([
          AttributeModel.attributeResult,
          AttributeModel.publicAttributeResult,
        ]),
      },
      mcp: {
        name: "get_attribute",
        description:
          "Return one attribute with its values. Use an id from list_attributes.",
      },
    },
    async ({ params, query, user }) => {
      const attribute = await attributeService.getById(params);
      return attribute instanceof Error || isAdmin(user)
        ? attribute
        : resolveAttribute(attribute, query.locale);
    },
  )
  .patch(
    "/:id",
    {
      access: "admin",
      body: AttributeModel.patchBody,
      response: {
        200: AttributeModel.attributeResult,
      },
      mcp: {
        name: "update_attribute",
        description:
          "Rename an attribute: translations: { create: [{ locale, name }] for a language it lacks, update: [{ locale, name }] for one it has, delete: [locale] }, each language once.",
      },
    },
    async ({ params, body }) =>
      await attributeService.patch({ ...params, ...body }),
  )
  .delete(
    "/:id",
    {
      access: "admin",
      mcp: {
        name: "delete_attribute",
        description: "Delete an attribute and its values. Irreversible.",
      },
    },
    async ({ params }) => await attributeService.delete(params),
  )
  .post(
    "/:id/values",
    {
      access: "admin",
      body: AttributeValueModel.postBody,
      response: { 201: AttributeValueModel.attributeValueResult },
      mcp: {
        name: "create_attribute_value",
        description:
          'Add a value to an attribute. id is the attribute id. e.g. { translations: [{ locale: "fr", name: "inde" }] }.',
      },
    },
    async ({ params, body }) =>
      await attributeValueService.post({ ...params, ...body }),
  )
  .group("/values", (app) =>
    app
      .guard({ schema: "merge", params: uuidGuard })
      .patch(
        "/:id",
        {
          access: "admin",
          body: AttributeValueModel.patchBody,
          response: {
            200: AttributeValueModel.attributeValueResult,
          },
          mcp: {
            name: "update_attribute_value",
            description:
              "Rename an attribute value. id is the value id from get_attribute. translations: { create: [{ locale, name }] for a language it lacks, update: [{ locale, name }] for one it has, delete: [locale] }, each language once.",
          },
        },
        async ({ params, body }) =>
          await attributeValueService.patch({ ...params, ...body }),
      )
      .delete(
        "/:id",
        {
          access: "admin",
          mcp: {
            name: "delete_attribute_value",
            description:
              "Delete an attribute value. id is the value id from get_attribute. Irreversible.",
          },
        },
        async ({ params: { id } }) =>
          await attributeValueService.delete({ id }),
      ),
  );

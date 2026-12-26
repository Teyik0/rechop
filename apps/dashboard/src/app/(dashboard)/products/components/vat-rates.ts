import { TAX_RATES } from "@rechop/server/modules/products/constants";
import * as ProductModel from "@rechop/server/modules/products/model";
import { t } from "elysia";
import type { TSchema } from "typebox";

import { formatList, formatRate } from "../../../../lib/format";
import type { PackContents } from "./pack-draft";

const RATE_NAMES = {
  2000: "Alcohol, sweets, most goods",
  1000: "Food to eat right away",
  550: "Food that keeps, closed drinks",
  210: "Food sold in Corsica",
} satisfies Record<ProductModel.taxRate, string>;

export const rateItems = () =>
  TAX_RATES.toReversed().map((rate) => ({
    label: `${formatRate(rate)} · ${RATE_NAMES[rate]}`,
    rate,
    value: String(rate),
  }));

export const rateOf = (key: string) =>
  TAX_RATES.find((rate) => String(rate) === key);

const rateFormTool = <Rate extends TSchema>(
  noun: "pack" | "product",
  taxRate: Rate,
  rule = "",
) => ({
  name: "fill_vat_rate",
  starter: {
    label: `Find the VAT rate of this ${noun}`,
    prompt: `Which VAT rate fits this ${noun}: `,
  },
  description: `Set the VAT rate of the ${noun} form open in the dashboard, and nothing else of it. It does not save: the user reviews and saves it. Use it, not the tool that fills the whole form, whenever only the rate is asked for. When the message describes the ${noun}, answer from it alone, without reading the store: set the rate once, then say why in one sentence. When it does not say what the ${noun} is, set nothing and ask.${rule}`,
  schema: t.Object({ taxRate }, { additionalProperties: false }),
});
export const productRateTool = rateFormTool("product", ProductModel.taxRate);
export const packRateTool = rateFormTool(
  "pack",
  ProductModel.packTaxRate,
  " When its items take different rates, set null, so that each is taxed at its own, unless the ones that differ are mere accessories.",
);

export const heldText = ({
  items,
  rates,
}: Pick<PackContents, "items" | "rates">) =>
  items.length
    ? `It holds: ${formatList(items)}${new Set(rates).size > 1 ? ", so items at different rates" : ""}`
    : undefined;

const ASKED_DESCRIPTION = 500;
const ASKED_SUMMARY = 120;

export const askRate = (
  kind: "pack" | "product",
  text: ProductModel.productTranslation | undefined,
  detail: string | undefined,
) =>
  [
    `Which VAT rate fits the ${kind} "${text?.name.trim()}"?`,
    detail,
    text?.description &&
      `Description: ${text.description.slice(0, ASKED_DESCRIPTION)}`,
    "Set it in the form and tell me why, or ask me if this is not enough to know.",
  ]
    .filter(Boolean)
    .join("\n");

export const askRates = (
  products: Pick<
    ProductModel.productListItem,
    "description" | "id" | "kind" | "name" | "taxRate" | "version"
  >[],
) =>
  [
    "Which VAT rate fits each of these products?",
    ...products.map(
      ({ description, id, kind, name, taxRate, version }) =>
        `- ${name}${kind === "BUNDLE" ? " (pack)" : ""}, now ${taxRate === null ? "by content" : formatRate(taxRate)} (id ${id}, version ${version}): ${description.slice(0, ASKED_SUMMARY)}`,
    ),
    "Say the right rate and the reason for each, then change only the ones that differ, all at once. Leave out and name the ones you cannot tell.",
  ].join("\n");

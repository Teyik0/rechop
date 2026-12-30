import { TAX_RATES } from "@rechop/server/modules/products/constants";
import * as ProductModel from "@rechop/server/modules/products/model";
import { t } from "elysia";
import type { TSchema } from "typebox";

import type { Starter } from "../../../../../components/chat";
import { formatList, formatRate } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import type { PackContents } from "./pack-draft";

const RATE_NAMES = {
  2000: m.products_rate_2000,
  1000: m.products_rate_1000,
  550: m.products_rate_550,
  210: m.products_rate_210,
} satisfies Record<ProductModel.taxRate, () => string>;

export const rateItems = () =>
  TAX_RATES.toReversed().map((rate) => ({
    label: `${formatRate(rate)} · ${RATE_NAMES[rate]()}`,
    rate,
    value: String(rate),
  }));

export const rateOf = (key: string) =>
  TAX_RATES.find((rate) => String(rate) === key);

const rateFormTool = <Rate extends TSchema>(
  noun: "pack" | "product",
  starter: Starter,
  taxRate: Rate,
  rule = "",
) => ({
  name: "fill_vat_rate",
  starter,
  description: `Set the VAT rate of the ${noun} form open in the dashboard, and nothing else of it. It does not save: the user reviews and saves it. Use it, not the tool that fills the whole form, whenever only the rate is asked for. When the message describes the ${noun}, answer from it alone, without reading the store: set the rate once, then say why in one sentence. When it does not say what the ${noun} is, set nothing and ask.${rule}`,
  schema: t.Object({ taxRate }, { additionalProperties: false }),
});
export const productRateTool = rateFormTool(
  "product",
  {
    label: m.chat_start_product_rate,
    prompt: m.chat_start_product_rate_prompt,
  },
  ProductModel.taxRate,
);
export const packRateTool = rateFormTool(
  "pack",
  { label: m.chat_start_pack_rate, prompt: m.chat_start_pack_rate_prompt },
  ProductModel.packTaxRate,
  " When its items take different rates, set null, so that each is taxed at its own, unless the ones that differ are mere accessories.",
);

export const heldText = ({
  items,
  rates,
}: Pick<PackContents, "items" | "rates">) =>
  items.length
    ? (new Set(rates).size > 1
        ? m.products_ask_rate_holds_mixed
        : m.products_ask_rate_holds)({ items: formatList(items) })
    : undefined;

const ASKED_DESCRIPTION = 500;
const ASKED_SUMMARY = 120;

export const askRate = (
  kind: "pack" | "product",
  text: ProductModel.productTranslation | undefined,
  detail: string | undefined,
) =>
  [
    (kind === "pack" ? m.products_ask_rate_pack : m.products_ask_rate_product)({
      name: text?.name.trim() ?? "",
    }),
    detail,
    text?.description &&
      m.products_ask_rate_description({
        text: text.description.slice(0, ASKED_DESCRIPTION),
      }),
    m.products_ask_rate_end(),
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
    m.products_ask_rates_start(),
    ...products.map(({ description, id, kind, name, taxRate, version }) =>
      (kind === "BUNDLE"
        ? m.products_ask_rates_pack
        : m.products_ask_rates_product)({
        id,
        name,
        rate:
          taxRate === null
            ? m.products_ask_rates_by_content()
            : formatRate(taxRate),
        text: description.slice(0, ASKED_SUMMARY),
        version,
      }),
    ),
    m.products_ask_rates_end(),
  ].join("\n");

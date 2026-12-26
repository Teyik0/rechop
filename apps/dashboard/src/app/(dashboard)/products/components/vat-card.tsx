import type * as CategoryModel from "@rechop/server/modules/categories/model";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { Button } from "@rechop/ui/components/button";
import { Card, CardContent } from "@rechop/ui/components/card";
import { SelectField } from "@rechop/ui/components/form";
import { Link } from "@teyik0/furin/link";
import { SparklesIcon } from "lucide-react";

import { AiFilled } from "../../../../components/chat";
import { formatList, formatRate } from "../../../../lib/format";
import type { PackContents } from "./pack-draft";
import { rateItems } from "./vat-rates";

type Rate = ProductModel.taxRate | null;

const RATE_HINTS = {
  2000: "Alcohol, sweets, milk chocolate and most goods.",
  1000: "Dishes to eat right away, and soft drinks served in a cup.",
  550: "Food that keeps, and soft drinks in a bottle or a can.",
  210: "Reduced rate of Corsica on food.",
} satisfies Record<ProductModel.taxRate, string>;
const BY_CONTENT_HINT =
  "The price is split over the items by what each costs alone, each at its own rate. For a menu with wine, or a set of products you also sell apart.";

const keyOf = (rate: Rate) => (rate === null ? "BY_CONTENT" : String(rate));
const BY_CONTENT = {
  label: "By content · Menu with wine",
  rate: null,
  value: keyOf(null),
};

export function VatCard({
  category,
  contents,
  filled,
  onAsk,
  onChange,
  unnamed,
  value,
  vatExempt,
}: {
  category?: CategoryModel.listedCategory;
  contents?: PackContents;
  filled: boolean;
  onAsk: () => void;
  onChange: (rate: Rate) => void;
  unnamed: boolean;
  value: Rate;
  vatExempt: boolean | undefined;
}) {
  const items = contents ? [...rateItems(), BY_CONTENT] : rateItems();
  const highest = Math.max(...(contents?.rates ?? []));
  return (
    <Card>
      <CardContent className="grid gap-3">
        <SelectField
          description={value === null ? BY_CONTENT_HINT : RATE_HINTS[value]}
          items={items}
          label={
            <>
              VAT Rate
              <AiFilled when={filled} />
            </>
          }
          labelEnd={
            <Button
              className="ml-auto"
              disabled={unnamed}
              onClick={onAsk}
              size="xs"
              title={
                unnamed
                  ? "Name it first"
                  : "The assistant suggests a rate from the name and the description"
              }
              type="button"
              variant="ghost"
            >
              <SparklesIcon data-icon="inline-start" />
              Ask AI
            </Button>
          }
          onChange={(key) => {
            const item = items.find((one) => one.value === key);
            if (item) {
              onChange(item.rate);
            }
          }}
          value={keyOf(value)}
        />
        {category && category.defaultTaxRate !== value ? (
          <p className="text-muted-foreground text-xs">
            The category {category.name} starts at{" "}
            {formatRate(category.defaultTaxRate)}: this product has its own
            rate.{" "}
            <button
              className="underline underline-offset-4"
              onClick={() => onChange(category.defaultTaxRate)}
              type="button"
            >
              Use {formatRate(category.defaultTaxRate)}
            </button>
          </p>
        ) : null}
        {value !== null && value < highest ? (
          <p className="text-warning text-sm" role="status">
            This pack holds an item at {formatRate(highest)}. One rate for the
            whole pack must be the highest of its items, unless that item is a
            mere accessory: otherwise, pick By content.
          </p>
        ) : null}
        {value === null && contents?.unpriced.length ? (
          <p className="text-warning text-sm" role="status">
            Not sold alone everywhere this pack is:{" "}
            {formatList(contents.unpriced)}. Without a price to compare, an item
            takes an average share of the pack. Give it a price alone, or check
            that share with your accountant.
          </p>
        ) : null}
        {value === null && contents?.collections.length ? (
          <p className="text-muted-foreground text-xs">
            A product of {formatList(contents.collections)} without a price
            alone takes an average share too.
          </p>
        ) : null}
        {value === null && contents?.stocks.length ? (
          <p className="text-muted-foreground text-xs">
            Counts for nothing in the split, unless it costs more to choose:{" "}
            {formatList(contents.stocks)}.
          </p>
        ) : null}
        {vatExempt ? (
          <p className="text-muted-foreground text-xs">
            Your business charges no VAT, as set in{" "}
            <Link className="underline underline-offset-4" to="/settings/legal">
              Settings › Legal
            </Link>
            : this rate is not applied.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

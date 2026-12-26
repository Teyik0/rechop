import { TAX_RATES } from "@rechop/server/modules/products/constants";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { Card, CardContent } from "@rechop/ui/components/card";
import { SelectField } from "@rechop/ui/components/form";
import { Link } from "@teyik0/furin/link";

import { AiFilled } from "../../../../components/chat";
import { formatList, formatRate } from "../../../../lib/format";
import type { PackContents } from "./pack-draft";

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
const itemsOf = (rates: Rate[]) =>
  rates.map((rate) => ({
    label: rate === null ? "By content" : formatRate(rate),
    rate,
    value: keyOf(rate),
  }));

export function VatCard({
  contents,
  filled,
  onChange,
  value,
  vatExempt,
}: {
  contents?: PackContents;
  filled: boolean;
  onChange: (rate: Rate) => void;
  value: Rate;
  vatExempt: boolean | undefined;
}) {
  const items = itemsOf([
    ...TAX_RATES.toReversed(),
    ...(contents ? [null] : []),
  ]);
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
          onChange={(key) => {
            const item = items.find((one) => one.value === key);
            if (item) {
              onChange(item.rate);
            }
          }}
          value={keyOf(value)}
        />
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

import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type * as CategoryModel from "@rechop/server/modules/categories/model";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { Button } from "@rechop/ui/components/button";
import { Card, CardContent } from "@rechop/ui/components/card";
import { SelectField } from "@rechop/ui/components/form";
import { SparklesIcon } from "lucide-react";

import { AiFilled } from "../../../../../components/chat";
import { Link } from "../../../../../components/link";
import { formatList, formatRate } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import type { PackContents } from "./pack-draft";
import { rateItems } from "./vat-rates";

type Rate = ProductModel.taxRate | null;

const RATE_HINTS = {
  2000: m.products_rate_2000_hint,
  1000: m.products_rate_1000_hint,
  550: m.products_rate_550_hint,
  210: m.products_rate_210_hint,
} satisfies Record<ProductModel.taxRate, () => string>;

const keyOf = (rate: Rate) => (rate === null ? "BY_CONTENT" : String(rate));
const byContent = () => ({
  label: m.products_by_content(),
  rate: null,
  value: keyOf(null),
});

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
  const items = contents ? [...rateItems(), byContent()] : rateItems();
  const highest = Math.max(...(contents?.rates ?? []));
  return (
    <Card>
      <CardContent className="grid grid-cols-1 gap-3">
        <SelectField
          description={
            value === null ? m.products_by_content_hint() : RATE_HINTS[value]()
          }
          items={items}
          label={
            <>
              {m.products_vat_rate()} <AiFilled when={filled} />
            </>
          }
          labelEnd={
            <Button
              className="ml-auto"
              disabled={unnamed}
              onClick={onAsk}
              size="xs"
              title={
                unnamed ? m.products_ask_ai_unnamed() : m.products_ask_ai_hint()
              }
              type="button"
              variant="ghost"
            >
              <SparklesIcon data-icon="inline-start" />
              {m.products_ask_ai()}
            </Button>
          }
          onChange={(key) => {
            const item = items.find((one) => one.value === key);
            if (item) {
              onChange(item.rate);
            }
          }}
          required
          value={keyOf(value)}
        />
        {category && category.defaultTaxRate !== value ? (
          <p className="text-muted-foreground text-xs">
            {m.products_vat_category({
              category: category.name,
              rate: formatRate(category.defaultTaxRate),
            })}{" "}
            <button
              className="underline underline-offset-4"
              onClick={() => onChange(category.defaultTaxRate)}
              type="button"
            >
              {m.products_vat_use({
                rate: formatRate(category.defaultTaxRate),
              })}
            </button>
          </p>
        ) : null}
        {value !== null && value < highest ? (
          <p className="text-warning text-sm" role="status">
            {m.products_vat_below({ rate: formatRate(highest) })}
          </p>
        ) : null}
        {value === null && contents?.unpriced.length ? (
          <p className="text-warning text-sm" role="status">
            {m.products_vat_unpriced({ items: formatList(contents.unpriced) })}
          </p>
        ) : null}
        {value === null && contents?.collections.length ? (
          <p className="text-muted-foreground text-xs">
            {m.products_vat_collections({
              items: formatList(contents.collections),
            })}
          </p>
        ) : null}
        {value === null && contents?.stocks.length ? (
          <p className="text-muted-foreground text-xs">
            {m.products_vat_stocks({ items: formatList(contents.stocks) })}
          </p>
        ) : null}
        {vatExempt ? (
          <p className="text-muted-foreground text-xs">
            <ParaglideMessage
              markup={{
                link: ({ children }) => (
                  <Link
                    className="underline underline-offset-4"
                    to="/settings/legal"
                  >
                    {children}
                  </Link>
                ),
              }}
              message={m.products_vat_exempt}
            />
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

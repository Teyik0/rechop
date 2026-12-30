import { Input } from "@rechop/ui/components/input";
import { cn } from "@rechop/ui/lib/utils";
import type { ComponentProps } from "react";
import { useState } from "react";

import { formatAmount } from "../../../../../lib/format";
import type { PriceList, Prices } from "../../../../../lib/prices";
import {
  listLabel,
  priceIn,
  validAmount,
  withPrice,
} from "../../../../../lib/prices";
import { m } from "../../../../../paraglide/messages";

export function PriceInput({
  className,
  onBlur,
  onChange,
  value,
  ...props
}: Omit<ComponentProps<typeof Input>, "onChange" | "value"> & {
  onChange: (cents: number) => void;
  value: number;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <Input
      autoComplete="off"
      className={cn(
        "[appearance:textfield] text-right tabular-nums [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
        className,
      )}
      inputMode="decimal"
      min={0}
      onBlur={(e) => {
        setTyped(null);
        onBlur?.(e);
      }}
      onChange={(e) => {
        setTyped(e.target.value);
        onChange(Math.round(e.target.valueAsNumber * 100));
      }}
      placeholder={formatAmount(0)}
      step={0.01}
      type="number"
      value={typed ?? (Number.isNaN(value) ? "" : (value / 100).toFixed(2))}
      {...props}
    />
  );
}

export function PriceInputs({
  disabled,
  invalid,
  lists,
  name,
  onChange,
  path,
  value,
}: {
  disabled?: boolean;
  invalid: boolean;
  lists: PriceList[];
  name: string;
  onChange: (prices: Prices) => void;
  path: string;
  value: Prices;
}) {
  return (
    <div className="flex gap-2">
      {lists.map((list, index) => {
        const cents = priceIn(value, list) ?? Number.NaN;
        return (
          <PriceInput
            aria-invalid={
              invalid && !Number.isNaN(cents) && !validAmount(cents)
            }
            aria-label={m.products_price_in({ name, store: listLabel(list) })}
            className="w-24"
            disabled={disabled}
            id={`${path}.prices.${list.id}`}
            key={list.id}
            name={index === 0 ? `${path}.prices` : undefined}
            onChange={(next) => onChange(withPrice(value, list, next))}
            value={cents}
          />
        );
      })}
    </div>
  );
}

export function PriceHeads({ lists }: { lists: PriceList[] }) {
  return (
    <span className="gap-2">
      {lists.map((list) => (
        <span
          className="w-24 truncate text-right"
          key={list.id}
          title={listLabel(list)}
        >
          {listLabel(list)}
        </span>
      ))}
    </span>
  );
}

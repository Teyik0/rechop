import { FREE_SHIPPING_ABOVE, SHIPPING_COST } from "../constants";

interface Priced {
  discountAmount?: number | null;
  totalPrice: number;
}

export const shipping = (amount: number) =>
  amount > FREE_SHIPPING_ABOVE ? 0 : SHIPPING_COST;

export function sumLines<Line extends Priced>(
  lines: Line[],
  freeShipping = false,
) {
  const total = (key: "totalPrice" | "discountAmount") =>
    lines.reduce((sum, line) => sum + (line[key] ?? 0), 0);
  const subtotalAmount = total("totalPrice");
  const discountAmount = total("discountAmount");
  const shippingAmount = freeShipping
    ? 0
    : shipping(subtotalAmount - discountAmount);
  return {
    lines,
    subtotalAmount,
    discountAmount,
    shippingAmount,
    totalAmount: subtotalAmount - discountAmount + shippingAmount,
  };
}

export type Totals<Line extends Priced> = ReturnType<typeof sumLines<Line>>;

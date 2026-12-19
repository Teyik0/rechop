interface Priced {
  discountAmount?: number | null;
  totalPrice: number;
}

export function sumLines<Line extends Priced>(
  lines: Line[],
  shippingAmount: number,
) {
  const total = (key: "totalPrice" | "discountAmount") =>
    lines.reduce((sum, line) => sum + (line[key] ?? 0), 0);
  const subtotalAmount = total("totalPrice");
  const discountAmount = total("discountAmount");
  return {
    lines,
    subtotalAmount,
    discountAmount,
    shippingAmount,
    totalAmount: subtotalAmount - discountAmount + shippingAmount,
  };
}

export type Totals<Line extends Priced> = ReturnType<typeof sumLines<Line>>;

import { m } from "../paraglide/messages";
import type { Order } from "./types";

type OrderLine = Pick<
  Order["items"][number],
  "giftOf" | "productName" | "quantity" | "variantName"
> & {
  children: Pick<
    Order["items"][number]["children"][number],
    "productName" | "quantity" | "variantName"
  >[];
};

export const contentsOf = ({
  children,
  quantity: packs,
}: Pick<OrderLine, "children" | "quantity">) =>
  children
    .map(({ productName, quantity, variantName }) => {
      const perPack = quantity / packs;
      const name = variantName ? `${productName} ${variantName}` : productName;
      return perPack > 1 ? `${name} ×${perPack}` : name;
    })
    .join(", ");

export const lineName = (line: OrderLine) => {
  const contents = contentsOf(line);
  const name = [
    line.productName,
    line.variantName,
    line.giftOf && m.cart_line_gift(),
  ]
    .filter(Boolean)
    .join(" · ");
  return contents ? `${name} (${contents})` : name;
};

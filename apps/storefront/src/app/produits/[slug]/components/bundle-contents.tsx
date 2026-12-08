import type { publicProductResult } from "@spice-world/server/modules/products/model";

import { formatPrice } from "../../../../lib/format";
import { shot } from "../../../../lib/styles";

type Item = NonNullable<
  publicProductResult["variants"][number]["items"]
>[number];

export function BundleContents({
  items,
  price,
}: {
  items: Item[];
  price: number;
}) {
  const worth = items.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0,
  );
  return (
    <div className="border-line grid gap-4 border-t pt-[22px]">
      <h2 className="text-label uppercase opacity-80">Ce coffret contient</h2>
      <ul className="grid gap-3">
        {items.map((item) => (
          <li
            className="grid grid-cols-[48px_minmax(0,1fr)] items-center gap-3.5"
            key={item.variantId}
          >
            <span className={`${shot} aspect-square`}>
              {item.image ? (
                <img
                  alt=""
                  className="size-full object-cover mix-blend-multiply"
                  height={48}
                  loading="lazy"
                  src={item.image.urlThumb}
                  width={48}
                />
              ) : null}
            </span>
            <span className="min-w-0">
              <span className="tabular-nums">{item.quantity} × </span>
              {item.productSlug ? (
                <a
                  className="underline-offset-4 first-letter:uppercase hover:underline"
                  href={`/produits/${item.productSlug}`}
                >
                  {item.productName}
                </a>
              ) : (
                item.productName
              )}
              {item.attributeValues.length ? (
                <span className="text-mute">
                  {" "}
                  — {item.attributeValues.map(({ value }) => value).join(" · ")}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {worth > price ? (
        <p className="text-mute text-[13px] tabular-nums">
          Valeur {formatPrice(worth)} · vous économisez{" "}
          <b className="text-ink font-medium">{formatPrice(worth - price)}</b>
        </p>
      ) : null}
    </div>
  );
}

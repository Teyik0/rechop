import type { publicListItem } from "@rechop/server/modules/products/model";
import type { hostResult } from "@rechop/server/modules/stores/model";
import { Link } from "@teyik0/furin/link";

import { formatPrice } from "../lib/format";
import { shot } from "../lib/styles";
import { m } from "../paraglide/messages";

export function ProductCard({
  currency,
  family,
  fresh = false,
  product,
}: {
  currency: hostResult["currency"];
  family?: string;
  fresh?: boolean;
  product: Pick<
    publicListItem,
    | "img"
    | "imgMedium"
    | "kind"
    | "name"
    | "pieces"
    | "priceMax"
    | "priceMin"
    | "slug"
    | "stockState"
  >;
}) {
  const out = product.stockState === "out";
  return (
    <li>
      <Link
        className="group block"
        params={{ slug: product.slug }}
        to="/products/:slug"
      >
        <div
          className={`${shot} group-hover:outline-ink group-focus-visible:outline-ink aspect-3/4 group-hover:outline group-hover:-outline-offset-1 group-focus-visible:outline group-focus-visible:-outline-offset-1`}
        >
          {product.img && product.imgMedium ? (
            <img
              alt=""
              className={`size-full object-cover mix-blend-multiply ${out ? "opacity-55 grayscale-60" : ""}`}
              height={400}
              loading="lazy"
              sizes="(max-width: 900px) 50vw, 25vw"
              src={product.imgMedium}
              srcSet={`${product.img} 128w, ${product.imgMedium} 500w`}
              width={300}
            />
          ) : null}
          <Badge
            fresh={fresh}
            kind={product.kind}
            out={out}
            pieces={product.pieces}
          />
          <span
            aria-hidden="true"
            className="bg-ink text-label text-soft absolute inset-x-2.5 bottom-2.5 p-2.5 text-center uppercase opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
          >
            {m.catalog_view_product()}
          </span>
        </div>
        <div className="mt-3 flex items-baseline justify-between gap-3">
          <h3 className="min-w-0 text-[17px]/[1.2] tracking-[-0.01em]">
            {product.name}
          </h3>
          <Price
            currency={currency}
            max={product.priceMax}
            min={product.priceMin}
          />
        </div>
        {family ? (
          <p className="text-label mt-1 uppercase opacity-80">{family}</p>
        ) : null}
      </Link>
    </li>
  );
}

function Badge({
  fresh,
  kind,
  out,
  pieces,
}: {
  fresh: boolean;
  kind: publicListItem["kind"];
  out: boolean;
  pieces: number | null;
}) {
  const pack = kind === "BUNDLE" && !out;
  const packBadge =
    pieces === null
      ? m.catalog_pack_badge()
      : m.catalog_pack_badge_pieces({ count: pieces });
  const badge =
    (out && m.catalog_sold_out()) ||
    (pack && packBadge) ||
    (fresh && m.catalog_new());
  if (!badge) {
    return null;
  }
  return (
    <span
      className={`text-label absolute top-2.5 left-2.5 px-2 py-[3px] uppercase ${pack ? "bg-ink text-soft" : "bg-soft/92"}`}
    >
      {badge}
    </span>
  );
}

function Price({
  currency,
  max,
  min,
}: {
  currency: hostResult["currency"];
  max: number | null;
  min: number | null;
}) {
  if (min === null) {
    return null;
  }
  return (
    <span className="text-label whitespace-nowrap uppercase">
      {min === max
        ? formatPrice(min, currency)
        : m.catalog_price_from({ price: formatPrice(min, currency) })}
    </span>
  );
}

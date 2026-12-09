import type { publicListItem } from "@spice-world/server/modules/products/model";
import { Link } from "@teyik0/furin/link";

import { formatPrice } from "../lib/format";
import { shot } from "../lib/styles";
import { m } from "../paraglide/messages";

export function ProductCard({
  family,
  fresh = false,
  product,
}: {
  family?: string;
  fresh?: boolean;
  product: publicListItem;
}) {
  const out = product.stockState === "out";
  const badge = (out && m.catalog_sold_out()) || (fresh && m.catalog_new());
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
          {badge ? (
            <span className="bg-soft/92 text-label absolute top-2.5 left-2.5 px-2 py-[3px] uppercase">
              {badge}
            </span>
          ) : null}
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
          {product.priceMin === null ? null : (
            <span className="text-label whitespace-nowrap uppercase">
              {product.priceMin === product.priceMax
                ? formatPrice(product.priceMin)
                : m.catalog_price_from({
                    price: formatPrice(product.priceMin),
                  })}
            </span>
          )}
        </div>
        {family ? (
          <p className="text-label mt-1 uppercase opacity-80">{family}</p>
        ) : null}
      </Link>
    </li>
  );
}

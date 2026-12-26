import { Link } from "@tanstack/react-router";

import type { ListedProduct } from "../lib/rechop";
import { useShop } from "../lib/shop";
import { usePrice } from "./price";

export function ProductCard({ product }: { product: ListedProduct }) {
  const { prefix, texts } = useShop();
  const price = usePrice();
  const image = product.imgMedium ?? product.img;
  const ranged =
    product.priceMin !== null &&
    product.priceMax !== null &&
    product.priceMax > product.priceMin;
  return (
    <li className="group relative grid content-start gap-3">
      <div className="bg-card border-line aspect-square overflow-hidden rounded-(--radius-box) border">
        {image ? (
          <img
            alt=""
            className="size-full object-cover transition duration-300 group-hover:scale-[1.03]"
            height={480}
            loading="lazy"
            src={image}
            width={480}
          />
        ) : null}
      </div>
      <div className="grid gap-1">
        <h2 className="text-lg leading-snug first-letter:uppercase">
          <Link
            className="after:absolute after:inset-0"
            params={{ locale: prefix, slug: product.slug }}
            to="/{-$locale}/products/$slug"
          >
            {product.name}
          </Link>
        </h2>
        <p className="text-mute flex flex-wrap gap-x-3 text-sm">
          {product.priceMin === null ? null : (
            <span className="text-ink tabular-nums">
              {ranged
                ? texts.from(price(product.priceMin))
                : price(product.priceMin)}
            </span>
          )}
          {product.kind === "BUNDLE" ? <span>{texts.pack}</span> : null}
          {product.stockState === "out" ? (
            <span className="text-danger">{texts.outOfStock}</span>
          ) : null}
          {product.stockState === "low" ? <span>{texts.lowStock}</span> : null}
        </p>
      </div>
    </li>
  );
}

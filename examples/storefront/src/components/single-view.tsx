import { Link } from "@tanstack/react-router";
import { useState } from "react";

import type { Single } from "../lib/rechop";
import { useShop } from "../lib/shop";
import { AddToCart } from "./add-to-cart";
import { Gallery } from "./gallery";
import { Price } from "./price";

type Variant = Single["variants"][number];

const labelOf = (variant: Variant, index: number) =>
  variant.attributeValues.map(({ value }) => value).join(" · ") ||
  variant.sku ||
  String(index + 1);

const imagesOf = (product: Single, variant: Variant | undefined) => {
  const own = new Set(variant?.images.map(({ imageId }) => imageId));
  return own.size
    ? [
        ...product.images.filter(({ id }) => own.has(id)),
        ...product.images.filter(({ id }) => !own.has(id)),
      ]
    : product.images;
};

export function SingleView({ product }: { product: Single }) {
  const { prefix, texts } = useShop();
  const [variant, setVariant] = useState(
    () =>
      product.variants.find(({ stockState }) => stockState !== "out") ??
      product.variants[0],
  );
  const blockedBy = () => {
    if (!variant) {
      return texts.notSold;
    }
    return variant.stockState === "out" ? texts.outOfStock : undefined;
  };
  return (
    <article className="grid gap-10 md:grid-cols-2">
      <Gallery images={imagesOf(product, variant)} name={product.name} />
      <div className="grid content-start gap-6">
        <header className="grid gap-2">
          {product.category ? (
            <p className="text-mute text-sm first-letter:uppercase">
              {product.category.name}
            </p>
          ) : null}
          <h1 className="text-4xl first-letter:uppercase sm:text-5xl">
            {product.name}
          </h1>
          {variant ? (
            <p className="text-2xl">
              <Price amount={variant.price} currency={variant.currency} />
            </p>
          ) : null}
        </header>
        {product.variants.length > 1 ? (
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-semibold">
              {texts.choose}
            </legend>
            <div className="flex flex-wrap gap-2">
              {product.variants.map((one, index) => (
                <label
                  className="button-ghost has-checked:border-ink has-checked:ring-ink has-disabled:text-mute has-checked:ring-1 has-disabled:line-through"
                  key={one.id}
                >
                  <input
                    checked={one.id === variant?.id}
                    className="sr-only"
                    disabled={one.stockState === "out"}
                    name="variant"
                    onChange={() => setVariant(one)}
                    type="radio"
                  />
                  {labelOf(one, index)}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
        <AddToCart
          blocked={blockedBy()}
          item={variant && { variantId: variant.id }}
        />
        {product.perishable ? (
          <p className="text-mute text-sm">{texts.perishable}</p>
        ) : null}
        <p className="leading-relaxed whitespace-pre-line">
          {product.description}
        </p>
        {product.bundles.length ? (
          <ul className="flex flex-wrap gap-2 text-sm">
            {product.bundles.map((bundle) => (
              <li key={bundle.id}>
                <Link
                  className="link"
                  params={{ locale: prefix, slug: bundle.slug }}
                  to="/{-$locale}/products/$slug"
                >
                  {texts.pack} · {bundle.name}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </article>
  );
}

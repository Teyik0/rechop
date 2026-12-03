import type {
  commentsResult,
  publicProductResult,
} from "@spice-world/server/modules/products/model";
import { defineRoute, notFound } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import { useRef, useState } from "react";

import { ProductCard } from "../../../components/product-card";
import { api } from "../../../lib/api";
import { formatDate, formatPrice } from "../../../lib/format";

type Variant = publicProductResult["variants"][number];

const STOCK = {
  in: "En stock — expédié sous 48 h",
  low: "Stock limité — expédié sous 48 h",
  out: "Épuisé",
} as const;

const REASSURANCE = [
  ["Livraison offerte", "dès 40 €"],
  ["Retours", "30 jours"],
  ["Conditionné", "à Paris"],
] as const;

const has =
  (ids: string[]) =>
  ({ attributeValues }: Variant) =>
    ids.every((id) => attributeValues.some((value) => value.id === id));

function Gallery({ images }: { images: publicProductResult["images"] }) {
  const track = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const many = images.length > 1;
  return (
    <div className="gal">
      <div className="stage">
        <div
          aria-label="Photos du produit"
          className="track"
          onScroll={(event) =>
            setCurrent(
              Math.round(
                event.currentTarget.scrollLeft /
                  event.currentTarget.clientWidth,
              ),
            )
          }
          ref={track}
          role="region"
          tabIndex={many ? 0 : undefined}
        >
          {images.map((image, index) => (
            <div className="fog shot slide" key={image.id}>
              <img
                alt={image.altText ?? ""}
                fetchPriority={index ? undefined : "high"}
                height={1200}
                loading={index ? "lazy" : undefined}
                sizes="(max-width: 900px) 100vw, 58vw"
                src={image.urlLarge}
                srcSet={`${image.urlMedium} 500w, ${image.urlLarge} 1200w`}
                width={1200}
              />
            </div>
          ))}
        </div>
        {many ? (
          <span className="count mono">
            {current + 1} / {images.length}
          </span>
        ) : null}
      </div>
      {many ? (
        <ul className="thumbs">
          {images.map((image, index) => (
            <li key={image.id}>
              <button
                aria-current={index === current || undefined}
                aria-label={`Photo ${index + 1}`}
                className="shot fog"
                onClick={() =>
                  track.current?.scrollTo({
                    left: index * track.current.clientWidth,
                  })
                }
                type="button"
              >
                <img
                  alt=""
                  height={128}
                  loading="lazy"
                  src={image.urlThumb}
                  width={128}
                />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ProductView({
  comments,
  product,
}: {
  comments: commentsResult;
  product: publicProductResult;
}) {
  const [variant, setVariant] = useState(
    () =>
      product.variants.find(({ stockState }) => stockState !== "out") ??
      product.variants[0],
  );
  const attributes = product.category.attributes
    .map((attribute) => ({
      ...attribute,
      chosen: variant?.attributeValues.find(
        ({ attributeId }) => attributeId === attribute.id,
      ),
      values: attribute.values.filter(({ id }) =>
        product.variants.some(has([id])),
      ),
    }))
    .filter(({ values }) => values.length);
  const match = (attributeId: string, valueId: string) =>
    product.variants.find(
      has([
        ...(variant?.attributeValues ?? [])
          .filter((value) => value.attributeId !== attributeId)
          .map(({ id }) => id),
        valueId,
      ]),
    );
  return (
    <>
      <section className="pdp">
        <Gallery images={product.images} />
        <div className="buy">
          <nav aria-label="Fil d’Ariane" className="crumbs mono">
            <a className="crumb" href="/collection">
              Collection
            </a>
            <span aria-hidden="true">/</span>
            <Link
              className="crumb"
              search={{ categories: [product.category.name] }}
              to="/collection"
            >
              {product.category.name}
            </Link>
          </nav>
          <h1>{product.name}</h1>
          {variant ? (
            <p className="price">
              <b>{formatPrice(variant.price)}</b>
              <span className="mono dim">TTC</span>
            </p>
          ) : null}
          <p className="desc">{product.description}</p>
          {attributes.length ? (
            <div className="opts">
              {attributes.map((attribute) => (
                <fieldset key={attribute.id}>
                  <legend className="mono dim">
                    {attribute.name} — <b>{attribute.chosen?.value}</b>
                  </legend>
                  <div className="chips mono">
                    {attribute.values.map((value) => {
                      const target = match(attribute.id, value.id);
                      const out = target?.stockState === "out";
                      return (
                        <label
                          className={
                            target ? `chip${out ? "oos" : ""}` : "chip na"
                          }
                          key={value.id}
                        >
                          <input
                            checked={attribute.chosen?.id === value.id}
                            className="sr"
                            name={attribute.id}
                            onChange={() =>
                              setVariant(
                                target ??
                                  product.variants.find(has([value.id])),
                              )
                            }
                            type="radio"
                          />
                          {value.value}
                          {out ? <span className="sr"> (épuisé)</span> : null}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              ))}
            </div>
          ) : null}
          <button className="btn mono" disabled type="button">
            Bientôt disponible
          </button>
          {variant ? (
            <p className={`state mono ${variant.stockState}`}>
              {STOCK[variant.stockState]}
            </p>
          ) : null}
          <ul className="mini">
            {REASSURANCE.map(([title, detail]) => (
              <li key={title}>
                <span>{title}</span>
                <span>{detail}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="below">
        <div>
          <h2>Détails</h2>
          <dl className="dl">
            <div>
              <dt className="mono dim">Famille</dt>
              <dd>{product.category.name}</dd>
            </div>
            {attributes.map((attribute) =>
              attribute.chosen ? (
                <div key={attribute.id}>
                  <dt className="mono dim">{attribute.name}</dt>
                  <dd>{attribute.chosen.value}</dd>
                </div>
              ) : null,
            )}
          </dl>
        </div>
        {comments.total ? (
          <div>
            <h2>Avis ({comments.total})</h2>
            <ul className="reviews">
              {comments.comments.map((comment) => (
                <li key={comment.id}>
                  <p>{comment.text}</p>
                  <p className="mono dim">
                    {comment.user?.name ?? "Client"} ·{" "}
                    <time dateTime={new Date(comment.createdAt).toISOString()}>
                      {formatDate(comment.createdAt)}
                    </time>
                  </p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
    </>
  );
}

export const route = defineRoute("/produits/$slug/")
  .config({
    mode: "isr",
    revalidate: 600,
    tags: ["products"],
    params: t.Object({ slug: t.String({ minLength: 1 }) }),
  })
  .loader(async ({ params }) => {
    const { data: product, error } = await api.products.slug(params).get();
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    const [related, comments] = await Promise.all([
      api.products.get({
        query: {
          categories: [product.category.name],
          status: "PUBLISHED",
          take: 5,
        },
      }),
      api.products({ id: product.id }).comments.get({ query: { take: 15 } }),
    ]);
    if (related.error) {
      throw related.error;
    }
    if (comments.error) {
      throw comments.error;
    }
    return {
      comments: comments.data,
      product,
      related: related.data.filter(({ id }) => id !== product.id).slice(0, 4),
    };
  })
  .head(({ product }) => ({
    meta: [
      { title: `${product.name} — Spice World` },
      { name: "description", content: product.description },
      { property: "og:title", content: product.name },
      ...product.images
        .slice(0, 1)
        .map(({ urlLarge }) => ({ property: "og:image", content: urlLarge })),
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "Product",
          name: product.name,
          description: product.description,
          image: product.images.map(({ urlLarge }) => urlLarge),
          offers: product.variants.map((variant) => ({
            "@type": "Offer",
            availability: `https://schema.org/${variant.stockState === "out" ? "OutOfStock" : "InStock"}`,
            price: (variant.price / 100).toFixed(2),
            priceCurrency: variant.currency,
            sku: variant.sku ?? undefined,
          })),
        }).replaceAll("<", "\\u003c"),
      },
    ],
  }))
  .page(({ comments, product, related }) => (
    <>
      <ProductView comments={comments} key={product.id} product={product} />
      {related.length ? (
        <section aria-labelledby="related-title" className="sec">
          <h2 id="related-title">Dans la même famille</h2>
          <ul className="cards">
            {related.map((item) => (
              <ProductCard key={item.id} product={item} />
            ))}
          </ul>
        </section>
      ) : null}
    </>
  ));

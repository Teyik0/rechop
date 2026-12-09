import type { languageCode } from "@spice-world/server/modules/locales/model";
import type {
  commentsResult,
  publicProductResult,
  publicSingleResult,
} from "@spice-world/server/modules/products/model";
import { defineRoute, notFound } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import { useRef, useState } from "react";

import { AddToCart } from "../../../components/add-to-cart";
import { ProductCard } from "../../../components/product-card";
import { api } from "../../../lib/api";
import {
  formatDate,
  formatPrice,
  freeShippingAbove,
} from "../../../lib/format";
import { chip, shot } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";

export const route = defineRoute("/products/$slug/")
  .config({
    mode: "isr",
    revalidate: 600,
    tags: ["products"],
    params: t.Object({ slug: t.String({ minLength: 1 }) }),
  })
  .loader(async ({ locale, params, redirect }) => {
    const { data: product, error } = await api.products
      .slug({ slug: params.slug })
      .get({ query: { locale } });
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    if ("translations" in product) {
      throw new Error("The storefront reads products without a session");
    }
    if (product.kind === "BUNDLE") {
      notFound();
    }
    if (product.slug !== params.slug) {
      throw redirect(
        `/${locale}/products/${encodeURIComponent(product.slug)}/`,
        301,
      );
    }
    const [related, comments] = await Promise.all([
      api.products.get({
        query: {
          locale,
          categories: [product.category.id],
          status: "PUBLISHED",
          kind: "SINGLE",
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
          offers: product.variants.length
            ? product.variants.map((variant) => ({
                "@type": "Offer",
                availability: `https://schema.org/${variant.stockState === "out" ? "OutOfStock" : "InStock"}`,
                price: (variant.price / 100).toFixed(2),
                priceCurrency: variant.currency,
                sku: variant.sku ?? undefined,
              }))
            : undefined,
        }).replaceAll("<", "\\u003c"),
      },
    ],
  }))
  .page(({ comments, locale, product, related }) => (
    <>
      <ProductView
        comments={comments}
        key={product.id}
        locale={locale}
        product={product}
      />
      {related.length ? (
        <section aria-labelledby="related-title" className="px-gutter pt-24">
          <h2 className="text-title mb-6" id="related-title">
            {m.catalog_related()}
          </h2>
          <ul className="grid grid-cols-2 gap-3.5 md:grid-cols-4">
            {related.map((item) => (
              <ProductCard key={item.id} product={item} />
            ))}
          </ul>
        </section>
      ) : null}
    </>
  ));

type Variant = publicSingleResult["variants"][number];

const STOCK = {
  in: [m.catalog_stock_in, "before:bg-leaf"],
  low: [m.catalog_stock_low, "before:bg-ochre"],
  out: [m.catalog_sold_out, "before:bg-ember"],
} as const;

const REASSURANCE = [
  [m.catalog_reassurance_shipping, m.catalog_reassurance_shipping_detail],
  [m.catalog_reassurance_returns, m.catalog_reassurance_returns_detail],
  [m.catalog_reassurance_packed, m.catalog_reassurance_packed_detail],
] as const;

const columns =
  "grid grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] md:gap-14";

const has =
  (ids: string[]) =>
  ({ attributeValues }: Variant) =>
    ids.every((id) => attributeValues.some((value) => value.id === id));

function Gallery({
  images,
  name,
}: Pick<publicProductResult, "images" | "name">) {
  const track = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const many = images.length > 1;
  return (
    <div className="grid gap-3">
      <div className="relative">
        <div
          aria-label={m.catalog_gallery()}
          className="flex snap-x snap-mandatory [scrollbar-width:none] overflow-x-auto scroll-smooth motion-reduce:scroll-auto"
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
            <div
              className={`${shot} aspect-square flex-[0_0_100%] snap-start`}
              key={image.id}
            >
              <img
                alt={
                  many
                    ? m.catalog_photo_alt({
                        index: index + 1,
                        name,
                        total: images.length,
                      })
                    : name
                }
                className="size-full object-cover mix-blend-multiply"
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
          <span className="bg-soft/92 text-label absolute right-3 bottom-3 px-2 py-[3px] tabular-nums">
            {current + 1} / {images.length}
          </span>
        ) : null}
      </div>
      {many ? (
        <ul className="px-gutter flex gap-2 overflow-x-auto md:gap-2.5 md:px-0">
          {images.map((image, index) => (
            <li key={image.id}>
              <button
                aria-current={index === current || undefined}
                aria-label={m.catalog_photo({ index: index + 1 })}
                className={`${shot} aria-[current]:outline-ink aspect-square w-14 cursor-pointer opacity-60 transition-opacity hover:opacity-100 aria-[current]:opacity-100 aria-[current]:outline aria-[current]:outline-offset-3 md:w-[88px]`}
                onClick={() =>
                  track.current?.scrollTo({
                    left: index * track.current.clientWidth,
                  })
                }
                type="button"
              >
                <img
                  alt=""
                  className="size-full object-cover mix-blend-multiply"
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
  locale,
  product,
}: {
  comments: commentsResult;
  locale: languageCode;
  product: publicSingleResult;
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
      <section
        className={`${columns} md:px-gutter items-start gap-7 pt-24 md:pt-28`}
        data-header="ink"
      >
        <Gallery images={product.images} name={product.name} />
        <div className="px-gutter grid gap-[22px] pt-2 md:px-0">
          <nav
            aria-label={m.catalog_breadcrumb()}
            className="text-label text-mute flex flex-wrap gap-2 uppercase"
          >
            <Link className={crumb} to="/collection">
              {m.catalog_breadcrumb_collection()}
            </Link>
            <span aria-hidden="true">/</span>
            <Link
              className={crumb}
              search={{ categories: [product.category.name] }}
              to="/collection"
            >
              {product.category.name}
            </Link>
          </nav>
          <h1 className="text-[clamp(36px,4.2vw,56px)] leading-[1.02] font-light tracking-[-0.035em] text-balance first-letter:uppercase">
            {product.name}
          </h1>
          {variant ? (
            <p className="flex items-baseline gap-3">
              <b className="text-3xl/none font-light tracking-[-0.02em] tabular-nums">
                {formatPrice(variant.price)}
              </b>
              <span className="text-label uppercase opacity-80">
                {m.catalog_tax_included()}
              </span>
            </p>
          ) : null}
          <p className="text-mute max-w-[52ch]">{product.description}</p>
          {attributes.length ? (
            <div className="border-line grid gap-[18px] border-y py-[22px]">
              {attributes.map((attribute) => (
                <fieldset className="min-w-0" key={attribute.id}>
                  <legend className="text-label mb-2.5 uppercase opacity-80">
                    {attribute.name} —{" "}
                    <b className="text-ink text-[13px] font-medium tracking-normal normal-case">
                      {attribute.chosen?.value}
                    </b>
                  </legend>
                  <div className="text-label flex flex-wrap gap-1.5 uppercase">
                    {attribute.values.map((value) => {
                      const target = match(attribute.id, value.id);
                      const out = target?.stockState === "out";
                      return (
                        <label
                          className={`${chip} has-checked:border-ink has-checked:bg-ink has-checked:text-soft has-focus-visible:outline-ink cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-3 ${target ? "" : "border-dashed opacity-70"} ${out ? "line-through" : ""}`}
                          key={value.id}
                        >
                          <input
                            checked={attribute.chosen?.id === value.id}
                            className="sr-only"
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
                          {out ? (
                            <span className="sr-only">
                              {" "}
                              {m.catalog_option_sold_out()}
                            </span>
                          ) : null}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              ))}
            </div>
          ) : null}
          {variant ? (
            <AddToCart locale={locale} name={product.name} variant={variant} />
          ) : (
            <PackOnly bundles={product.bundles} />
          )}
          {variant && product.bundles.length ? (
            <p className="text-label text-mute uppercase">
              {m.catalog_also_in_packs({
                packs: product.bundles.map((pack) => pack.name).join(", "),
              })}
            </p>
          ) : null}
          {variant ? (
            <p
              className={`text-label flex items-center gap-2 uppercase before:size-[7px] before:rounded-full ${STOCK[variant.stockState][1]}`}
            >
              {STOCK[variant.stockState][0]()}
            </p>
          ) : null}
          <ul className="text-mute grid gap-1.5 text-[13px]">
            {REASSURANCE.map(([title, detail]) => {
              const label = title();
              return (
                <li
                  className="border-line flex justify-between gap-3 border-b pb-1.5"
                  key={label}
                >
                  <span>{label}</span>
                  <span>{detail({ amount: freeShippingAbove() })}</span>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      <section className={`${columns} px-gutter gap-7 pt-24`}>
        <div>
          <h2 className="text-title mb-6">{m.catalog_details()}</h2>
          <dl className="border-line border-t">
            <div className={row}>
              <dt className="text-label uppercase opacity-80">
                {m.catalog_family()}
              </dt>
              <dd className="first-letter:uppercase">
                {product.category.name}
              </dd>
            </div>
            {attributes.map((attribute) =>
              attribute.chosen ? (
                <div className={row} key={attribute.id}>
                  <dt className="text-label uppercase opacity-80">
                    {attribute.name}
                  </dt>
                  <dd className="first-letter:uppercase">
                    {attribute.chosen.value}
                  </dd>
                </div>
              ) : null,
            )}
          </dl>
        </div>
        {comments.total ? (
          <div>
            <h2 className="text-title mb-6">
              {m.catalog_reviews({ total: comments.total })}
            </h2>
            <ul className="grid gap-5">
              {comments.comments.map((comment) => (
                <li
                  className="border-line grid gap-1.5 border-b pb-5"
                  key={comment.id}
                >
                  <p>{comment.text}</p>
                  <p className="text-label uppercase opacity-80">
                    {comment.user?.name ?? m.catalog_customer()} ·{" "}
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

const crumb =
  "underline decoration-line underline-offset-4 hover:decoration-current";

type Pack = publicSingleResult["bundles"][number];

function PackOnly({ bundles }: { bundles: Pack[] }) {
  return (
    <div className="border-line grid gap-3 border-y py-[22px]">
      <p className="text-label uppercase">{m.catalog_pack_only()}</p>
      {bundles.length ? (
        <>
          <p className="text-mute text-[13px]">
            {m.catalog_pack_only_in({ count: bundles.length })}
          </p>
          <ul className="grid gap-1.5">
            {bundles.map((pack) => (
              <li
                className="text-[19px]/[1.2] tracking-[-0.01em] first-letter:uppercase"
                key={pack.id}
              >
                {pack.name}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-mute text-[13px]">{m.catalog_pack_only_none()}</p>
      )}
    </div>
  );
}

const row =
  "grid grid-cols-[minmax(120px,1fr)_2fr] gap-6 border-line border-b py-3.5";

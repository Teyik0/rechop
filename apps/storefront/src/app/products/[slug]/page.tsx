import type { languageCode } from "@rechop/server/modules/locales/model";
import type {
  commentsResult,
  publicProductResult,
  publicSingleResult,
} from "@rechop/server/modules/products/model";
import { defineRoute, notFound } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import { useState } from "react";

import { AddToCart } from "../../../components/add-to-cart";
import { ProductCard } from "../../../components/product-card";
import { api } from "../../../lib/api";
import { formatDate, formatPrice } from "../../../lib/format";
import type { ShippingOffer } from "../../../lib/shipping";
import { shippingOf } from "../../../lib/shipping";
import { chip } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { Gallery } from "./components/gallery";
import { PackView } from "./components/pack";
import { columns, crumb, Reassurance, StockLine } from "./components/shared";

export const route = defineRoute("/products/$slug/")
  .config({
    mode: "isr",
    revalidate: 600,
    params: t.Object({ slug: t.String({ minLength: 1 }) }),
  })
  .loader(async ({ locale, params, redirect, site }) => {
    const { data: store, error: unknown } = await api.stores
      .host({ host: site })
      .get();
    if (unknown) {
      if (unknown.status === 404) {
        notFound();
      }
      throw unknown;
    }
    const shop = api.stores({ storeId: store.id });
    const { data: product, error } = await shop.products
      .slug({ slug: params.slug })
      .get({ query: { locale } });
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    if (product.slug !== params.slug) {
      throw redirect(
        `/${locale}/products/${encodeURIComponent(product.slug)}/`,
        301,
      );
    }
    if (product.kind === "BUNDLE") {
      const parts = await partsOf(store.id, product, locale);
      return {
        kind: "BUNDLE" as const,
        parts,
        product,
        currency: store.currency,
        shipping: shippingOf(store),
        storeId: store.id,
        storeName: store.name,
      };
    }
    const [related, comments] = await Promise.all([
      shop.products.get({
        query: {
          locale,
          categories: [product.category.id],
          kind: "SINGLE",
          take: 5,
        },
      }),
      shop.products({ id: product.id }).comments.get({ query: { take: 15 } }),
    ]);
    if (related.error) {
      throw related.error;
    }
    if (comments.error) {
      throw comments.error;
    }
    return {
      comments: comments.data,
      kind: "SINGLE" as const,
      product,
      related: related.data.filter(({ id }) => id !== product.id).slice(0, 4),
      currency: store.currency,
      shipping: shippingOf(store),
      storeId: store.id,
      storeName: store.name,
    };
  })
  .head(({ product, storeName }) => ({
    meta: [
      { title: `${product.name} — ${storeName}` },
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
                price: (
                  ("fromPrice" in variant ? variant.fromPrice : variant.price) /
                  100
                ).toFixed(2),
                priceCurrency: variant.currency,
                sku: variant.sku ?? undefined,
              }))
            : undefined,
        }).replaceAll("<", "\\u003c"),
      },
    ],
  }))
  .page((data) =>
    data.kind === "BUNDLE" ? (
      <PackView
        currency={data.currency}
        key={data.product.id}
        locale={data.locale}
        pack={data.product}
        parts={data.parts}
        shipping={data.shipping}
        storeId={data.storeId}
      />
    ) : (
      <>
        <ProductView
          comments={data.comments}
          key={data.product.id}
          locale={data.locale}
          product={data.product}
          shipping={data.shipping}
          storeId={data.storeId}
        />
        {data.related.length ? (
          <section aria-labelledby="related-title" className="px-gutter pt-24">
            <h2 className="text-title mb-6" id="related-title">
              {m.catalog_related()}
            </h2>
            <ul className="grid grid-cols-2 gap-3.5 md:grid-cols-4">
              {data.related.map((item) => (
                <ProductCard
                  currency={data.currency}
                  key={item.id}
                  product={item}
                />
              ))}
            </ul>
          </section>
        ) : null}
      </>
    ),
  );

type Pack = Extract<publicProductResult, { kind: "BUNDLE" }>;

const ALONE_MAX = 24;

async function partsOf(storeId: string, pack: Pack, locale: languageCode) {
  const ids = [
    ...new Set(
      pack.variants.flatMap(({ slots }) =>
        slots.flatMap(({ options }) =>
          options.flatMap((option) =>
            "productId" in option ? [option.productId] : [],
          ),
        ),
      ),
    ),
  ].slice(0, ALONE_MAX);
  if (!ids.length) {
    return [];
  }
  const { data, error } = await api.stores({ storeId }).products.get({
    query: {
      locale,
      ids,
      kind: "SINGLE",
      take: ids.length,
    },
  });
  if (error) {
    throw error;
  }
  return data;
}

type Variant = publicSingleResult["variants"][number];

const has =
  (ids: string[]) =>
  ({ attributeValues }: Variant) =>
    ids.every((id) => attributeValues.some((value) => value.id === id));

function ProductView({
  comments,
  locale,
  product,
  shipping,
  storeId,
}: {
  comments: commentsResult;
  locale: languageCode;
  product: publicSingleResult;
  shipping: ShippingOffer;
  storeId: string;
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
        <Gallery
          images={product.images}
          name={product.name}
          variant={variant}
        />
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
                {formatPrice(variant.price, variant.currency)}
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
            <AddToCart
              currency={variant.currency}
              locale={locale}
              name={product.name}
              storeId={storeId}
              variant={variant}
            />
          ) : (
            <PackOnly bundles={product.bundles} />
          )}
          {variant && product.bundles.length ? (
            <p className="text-label text-mute uppercase">
              {m.catalog_also_in_packs()}{" "}
              {product.bundles.map((pack, index) => (
                <span key={pack.id}>
                  {index ? ", " : null}
                  <Link
                    className={crumb}
                    params={{ slug: pack.slug }}
                    to="/products/:slug"
                  >
                    {pack.name}
                  </Link>
                </span>
              ))}
            </p>
          ) : null}
          {variant ? <StockLine state={variant.stockState} /> : null}
          <Reassurance shipping={shipping} />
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

type Holder = publicSingleResult["bundles"][number];

function PackOnly({ bundles }: { bundles: Holder[] }) {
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
                <Link
                  className={crumb}
                  params={{ slug: pack.slug }}
                  to="/products/:slug"
                >
                  {pack.name}
                </Link>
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

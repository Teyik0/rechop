import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { defineRoute, notFound } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";

import { ProductCard } from "../components/product-card";
import { api, pageError, rechopOf } from "../lib/api";
import { shippingOf, shippingPromise } from "../lib/shipping";
import { btn } from "../lib/styles";
import { m } from "../paraglide/messages";

export const route = defineRoute("/")
  .config({
    mode: "isr",
    revalidate: 600,
  })
  .loader(async ({ locale, site }) => {
    const { data: store, error } = await api.stores.host({ host: site }).get();
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    const shop = rechopOf(store.id);
    const [products, categories] = await Promise.all([
      shop.products.list({
        locale,
        collection: "featured",
        kind: "SINGLE",
        take: 4,
      }),
      shop.categories.list({ locale, take: 3 }),
    ]);
    if (products.error) {
      throw pageError(products.error);
    }
    if (categories.error) {
      throw pageError(categories.error);
    }
    return {
      categories: categories.data,
      currency: store.currency,
      shipping: shippingOf(store),
      products: products.data,
    };
  })
  .head(() => ({
    meta: [
      { title: m.home_meta_title() },
      { name: "description", content: m.home_meta_description() },
    ],
  }))
  .page(({ categories, currency, products, shipping }) => (
    <>
      <section className="fog px-gutter text-soft bg-(image:--spot-hero) pt-[130px] pb-10 text-center sm:pt-[150px]">
        <p className="text-label uppercase opacity-80">
          {m.home_hero_eyebrow()}
        </p>
        <h1 className="mt-3.5 text-[clamp(52px,9vw,120px)] leading-[0.95] font-light tracking-[-0.035em]">
          <ParaglideMessage
            markup={{
              em: ({ children }) => (
                <em className="not-italic opacity-70">{children}</em>
              ),
            }}
            message={m.home_hero_title}
          />
        </h1>
        <p className="mt-4 text-base/[1.6]">{m.home_hero_subtitle()}</p>
        <img
          alt=""
          className="mx-auto mt-2 block aspect-[1440/926] h-auto w-[min(100%,720px)]"
          fetchPriority="high"
          height={463}
          sizes="(max-width: 720px) 100vw, 720px"
          src="/public/img/tins-hero-720.webp"
          srcSet="/public/img/tins-hero-720.webp 720w, /public/img/tins-hero-1440.webp 1440w"
          width={720}
        />
        <div className="flex flex-wrap justify-center gap-3">
          <Link
            className={`${btn} bg-ink text-soft basis-full hover:bg-black sm:basis-auto`}
            to="/collection"
          >
            {m.home_hero_shop()}
          </Link>
          <a
            className={`${btn} bg-soft/92 text-ink hover:bg-soft basis-full sm:basis-auto`}
            href="#gift-box"
          >
            {m.home_hero_gifts()}
          </a>
        </div>
      </section>

      {products.length ? (
        <section
          aria-labelledby="collection-title"
          className="px-gutter scroll-mt-6 pt-24"
          id="collection"
        >
          <h2 className="text-title mb-6" id="collection-title">
            {m.home_featured_title()}
          </h2>
          <ul className="grid grid-cols-2 gap-3.5 md:grid-cols-4">
            {products.map((product) => (
              <ProductCard
                currency={currency}
                key={product.id}
                product={product}
              />
            ))}
          </ul>
        </section>
      ) : null}

      <section
        aria-labelledby="gift-box-title"
        className="fog mx-gutter text-soft mt-24 grid min-h-[420px] scroll-mt-6 items-center bg-(image:--spot-gift) md:grid-cols-[1.2fr_1fr]"
        id="gift-box"
      >
        <img
          alt=""
          className="block aspect-[1300/840] h-auto w-full"
          height={420}
          loading="lazy"
          sizes="(max-width: 56.25rem) 100vw, 55vw"
          src="/public/img/tins-trio-650.webp"
          srcSet="/public/img/tins-trio-650.webp 650w, /public/img/tins-trio-1300.webp 1300w"
          width={650}
        />
        <div className="px-gutter grid gap-3.5 pb-10 md:py-10 md:pl-0">
          <p className="text-label uppercase opacity-80">
            {m.home_gift_eyebrow()}
          </p>
          <h2 className="text-title" id="gift-box-title">
            {m.home_gift_title()}
          </h2>
          <p className="max-w-[30ch]">{m.home_gift_description()}</p>
          <p className="text-label uppercase">{m.home_gift_soon()}</p>
        </div>
      </section>

      {categories.length ? (
        <section
          aria-labelledby="familles-title"
          className="px-gutter scroll-mt-6 pt-24"
          id="familles"
        >
          <h2 className="text-title mb-6" id="familles-title">
            {m.home_families_title()}
          </h2>
          <ul className="grid gap-3.5 sm:grid-cols-3">
            {categories.map((category) => (
              <li key={category.id}>
                <Link
                  className="fog flex aspect-video items-end bg-(image:--spot-cat) p-5 sm:aspect-square"
                  search={{ categories: [category.name] }}
                  to="/collection"
                >
                  <img
                    alt=""
                    className="absolute inset-0 -z-2 size-full object-cover opacity-85 mix-blend-multiply"
                    height={500}
                    loading="lazy"
                    src={category.image.urlMedium}
                    width={500}
                  />
                  <h3 className="text-[28px] leading-[1.2] font-light capitalize">
                    {category.name}
                  </h3>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <ul
        aria-label={m.home_promises()}
        className="mx-gutter border-line mt-24 grid grid-cols-2 border-y md:grid-cols-4"
      >
        {[
          shippingPromise(shipping) ?? [],
          PROMISES.map(([title, detail]) => ({
            title: title(),
            detail: detail(),
          })),
        ]
          .flat()
          .map(({ title, detail }) => (
            <li
              className="text-mute grid gap-1 py-[22px] pr-4 text-sm/[1.6]"
              key={title}
            >
              <span className="text-ink text-label uppercase">{title}</span>
              <span>{detail}</span>
            </li>
          ))}
      </ul>
    </>
  ));

const PROMISES = [
  [m.home_promise_dispatch, m.home_promise_dispatch_detail],
  [m.home_promise_payment, m.home_promise_payment_detail],
  [m.home_promise_returns, m.home_promise_returns_detail],
] as const;

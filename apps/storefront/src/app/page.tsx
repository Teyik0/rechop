import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";

import { ProductCard } from "../components/product-card";
import { Tins } from "../components/tins";
import { api } from "../lib/api";
import { freeShippingAbove } from "../lib/format";
import { btn } from "../lib/styles";
import type { Label } from "../three/tin";

export const route = defineRoute("/")
  .config({
    mode: "isr",
    revalidate: 600,
    tags: ["products", "categories", "locales"],
  })
  .loader(async () => {
    const locales = await api.locales.get();
    if (locales.error) {
      throw locales.error;
    }
    const locale = locales.data.find(({ isDefault }) => isDefault)?.code ?? "";
    const [products, categories] = await Promise.all([
      api.products.get({
        query: {
          locale,
          collection: "featured",
          status: "PUBLISHED",
          take: 4,
        },
      }),
      api.categories.get({ query: { locale, take: 3 } }),
    ]);
    if (products.error) {
      throw products.error;
    }
    if (categories.error) {
      throw categories.error;
    }
    return { categories: categories.data, products: products.data };
  })
  .head(() => ({
    meta: [
      { title: "Spice World — Épices d’exception" },
      {
        name: "description",
        content:
          "Épices d’exception choisies à la source et conditionnées à Paris.",
      },
    ],
  }))
  .page(({ categories, products }) => (
    <>
      <section className="fog px-gutter text-soft bg-(image:--spot-hero) pt-[130px] pb-10 text-center sm:pt-[150px]">
        <p className="text-label uppercase opacity-80">Nouvelle collection</p>
        <h1 className="mt-3.5 text-[clamp(52px,9vw,120px)] leading-[0.95] font-light tracking-[-0.035em]">
          Épices <em className="not-italic opacity-70">d’exception.</em>
        </h1>
        <p className="mt-4 text-base/[1.6]">
          Choisies à la source, conditionnées à Paris.
        </p>
        <Tins labels={HERO} layout="hero" />
        <div className="flex flex-wrap justify-center gap-3">
          <a
            className={`${btn} bg-ink text-soft basis-full hover:bg-black sm:basis-auto`}
            href="/collection"
          >
            Découvrir la collection
          </a>
          <a
            className={`${btn} bg-soft/92 text-ink hover:bg-soft basis-full sm:basis-auto`}
            href="#coffret"
          >
            Coffrets cadeaux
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
            Les incontournables
          </h2>
          <ul className="grid grid-cols-2 gap-3.5 md:grid-cols-4">
            {products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </ul>
        </section>
      ) : null}

      <section
        aria-labelledby="coffret-title"
        className="fog mx-gutter text-soft mt-24 grid min-h-[420px] scroll-mt-6 items-center bg-(image:--spot-gift) md:grid-cols-[1.2fr_1fr]"
        id="coffret"
      >
        <Tins labels={TRIO} layout="trio" />
        <div className="px-gutter grid gap-3.5 pb-10 md:py-10 md:pl-0">
          <p className="text-label uppercase opacity-80">Coffret</p>
          <h2 className="text-title" id="coffret-title">
            Le coffret Découverte
          </h2>
          <p className="max-w-[30ch]">
            Trois épices essentielles dans un écrin, prêt à offrir.
          </p>
          <p className="text-label uppercase">Bientôt disponible</p>
        </div>
      </section>

      {categories.length ? (
        <section
          aria-labelledby="familles-title"
          className="px-gutter scroll-mt-6 pt-24"
          id="familles"
        >
          <h2 className="text-title mb-6" id="familles-title">
            Par famille
          </h2>
          <ul className="grid gap-3.5 sm:grid-cols-3">
            {categories.map((category) => (
              <li key={category.id}>
                <Link
                  className="fog flex aspect-video items-end bg-(image:--spot-cat) p-5 sm:aspect-square"
                  search={{ categories: [category.id] }}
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
        aria-label="Nos engagements"
        className="mx-gutter border-line mt-24 grid grid-cols-2 border-y md:grid-cols-4"
      >
        {REASSURANCE.map(([title, detail]) => (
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

const KAMPOT: Label = {
  accent: "#8E1D16",
  meta: "CAMBODGE · 40 G",
  name: "Poivre rouge de Kampot",
  no: "N°01",
};
const HERO = [KAMPOT];
const TRIO: Label[] = [
  {
    accent: "#56622F",
    meta: "NÉPAL · 30 G",
    name: "Baie de Timut",
    no: "N°02",
  },
  KAMPOT,
  { accent: "#2F4A59", meta: "JAPON · 20 G", name: "Sansho vert", no: "N°03" },
];

const REASSURANCE = [
  ["Livraison offerte", `Au-delà de ${freeShippingAbove} d’achat`],
  ["Expédié sous 48 h", "Depuis Paris"],
  ["Paiement sécurisé", "Carte, Apple Pay"],
  ["Retours 30 jours", "Sans justification"],
] as const;

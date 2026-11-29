import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";

import { ProductCard } from "../components/product-card";
import { Tins } from "../components/tins";
import { api } from "../lib/api";
import type { Label } from "../three/tin";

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
  ["Livraison offerte", "Dès 40 € d’achat"],
  ["Expédié sous 48 h", "Depuis Paris"],
  ["Paiement sécurisé", "Carte, Apple Pay"],
  ["Retours 30 jours", "Sans justification"],
] as const;

export const route = defineRoute("/")
  .config({ mode: "isr", revalidate: 600, tags: ["products", "categories"] })
  .loader(async () => {
    const [products, categories] = await Promise.all([
      api.products.get({
        query: { collection: "featured", status: "PUBLISHED", take: 4 },
      }),
      api.categories.get({ query: { take: 3 } }),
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
      <section className="hero fog">
        <p className="mono dim">Nouvelle collection</p>
        <h1>
          Épices <em>d’exception.</em>
        </h1>
        <p className="sub">Choisies à la source, conditionnées à Paris.</p>
        <Tins labels={HERO} layout="hero" />
        <div className="ctas mono">
          <a className="btn" href="/collection">
            Découvrir la collection
          </a>
          <a className="btn light" href="#coffret">
            Coffrets cadeaux
          </a>
        </div>
      </section>

      {products.length ? (
        <section
          aria-labelledby="collection-title"
          className="sec"
          id="collection"
        >
          <h2 id="collection-title">Les incontournables</h2>
          <ul className="cards">
            {products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </ul>
        </section>
      ) : null}

      <section
        aria-labelledby="coffret-title"
        className="gift fog"
        id="coffret"
      >
        <Tins labels={TRIO} layout="trio" />
        <div className="gift-t">
          <p className="mono dim">Coffret</p>
          <h2 id="coffret-title">Le coffret Découverte</h2>
          <p>Trois épices essentielles dans un écrin, prêt à offrir.</p>
          <p className="mono">Bientôt disponible</p>
        </div>
      </section>

      {categories.length ? (
        <section aria-labelledby="familles-title" className="sec" id="familles">
          <h2 id="familles-title">Par famille</h2>
          <ul className="cats">
            {categories.map((category) => (
              <li key={category.id}>
                <Link
                  className="cat fog"
                  search={{ categories: [category.name] }}
                  to="/collection"
                >
                  <img
                    alt=""
                    height={500}
                    loading="lazy"
                    src={category.image.urlMedium}
                    width={500}
                  />
                  <h3>{category.name}</h3>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <ul aria-label="Nos engagements" className="reas">
        {REASSURANCE.map(([title, detail]) => (
          <li key={title}>
            <span className="mono">{title}</span>
            <span>{detail}</span>
          </li>
        ))}
      </ul>
    </>
  ));

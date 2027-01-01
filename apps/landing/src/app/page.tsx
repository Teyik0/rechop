import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";

import { Assistant } from "../components/assistant";
import { buttonStyles, SignUp } from "../components/buttons";
import { City } from "../components/city";
import { Film } from "../components/film";
import { LegalLinks } from "../components/legal-page";
import { Logo } from "../components/logo";
import { Network } from "../components/network";
import { Packs } from "../components/packs";
import { Pricing } from "../components/pricing";
import { Product } from "../components/product";
import { Rush } from "../components/rush";
import { SiteHeader } from "../components/site-header";
import { StockModes } from "../components/stock-modes";
import { StoreRules } from "../components/store-rules";
import { Title } from "../components/title";
import { CONTENT } from "../content";
import { CONTACT_EMAIL, LANGUAGES, SIGN_IN_URL, SITE_URL } from "../lib/site";

export const route = defineRoute("/")
  .config({ mode: "ssg" })
  .head(({ locale }) => {
    const { description, title } = CONTENT[locale].meta;
    const image = `${SITE_URL}/public/film/share-${locale}.jpg`;
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:type", content: "website" },
        { property: "og:site_name", content: "Rechop" },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:url", content: `${SITE_URL}/${locale}` },
        { property: "og:image", content: image },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { name: "twitter:card", content: "summary_large_image" },
      ],
      links: [{ rel: "canonical", href: `${SITE_URL}/${locale}` }],
    };
  })
  .page(({ locale }) => {
    const content = CONTENT[locale];
    const { assistant, extras, film, final, footer, hero, nav, packs } =
      content;
    const { pricing, product, rush, stock, stores } = content;
    return (
      <>
        <SiteHeader locale={locale} nav={nav} />
        <main id="content">
          <section className="px-gutter under-gable grid items-center gap-x-8 gap-y-10 overflow-x-clip pt-32 lg:min-h-[min(100svh,64rem)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:pt-32">
            <div className="max-w-180">
              <Title as="h1" className="text-display" text={hero.title} />
              <p className="mt-7 max-w-[34ch] text-[clamp(1.2rem,1.7vw,1.5rem)] leading-snug font-medium">
                {hero.text}
              </p>
              <div className="mt-8 flex flex-wrap gap-2">
                <SignUp>{nav.signUp}</SignUp>
                <a className={buttonStyles.quiet} href="#film">
                  {hero.watch}
                </a>
              </div>
            </div>
            <Network hero={hero} />
          </section>

          <section
            className="gable under-gable bg-night px-gutter text-paper"
            id="film"
          >
            <div className="mx-auto max-w-300">
              <div className="mb-10 flex flex-wrap items-end justify-between gap-6">
                <Title accent="text-saffron" text={film.title} />
                <p className="text-soft max-w-[30ch] text-xl leading-snug">
                  {film.text}
                </p>
              </div>
              <Film film={film} locale={locale} />
            </div>
          </section>

          <section
            className="gable under-gable bg-saffron px-gutter"
            id="product"
          >
            <div className="mx-auto max-w-300">
              <Product locale={locale} product={product}>
                <div>
                  <Title accent="text-brick" text={product.title} />
                  <p className="mt-6 max-w-[42ch] text-xl leading-snug font-medium">
                    {product.text}
                  </p>
                </div>
              </Product>
            </div>
          </section>

          <section className="gable under-gable bg-cream px-gutter" id="stock">
            <div className="mx-auto max-w-300">
              <StockModes stock={stock}>
                <div>
                  <Title text={stock.title} />
                  <p className="mt-6 max-w-[42ch] text-xl leading-snug font-medium">
                    {stock.text}
                  </p>
                </div>
              </StockModes>
            </div>
          </section>

          <section className="gable under-gable bg-brick px-gutter text-paper">
            <div className="mx-auto max-w-300">
              <Packs packs={packs}>
                <div>
                  <Title accent="text-saffron" text={packs.title} />
                  <p className="mt-6 max-w-[42ch] text-xl leading-snug font-medium">
                    {packs.text}
                  </p>
                </div>
              </Packs>
            </div>
          </section>

          <section
            className="gable under-gable bg-saffron px-gutter"
            id="stores"
          >
            <div className="mx-auto max-w-300">
              <Title accent="text-brick" text={stores.title} />
              <p className="mt-6 mb-14 max-w-[42ch] text-xl leading-snug font-medium">
                {stores.text}
              </p>
              <StoreRules features={stores.features} />
            </div>
          </section>

          <section className="gable under-gable bg-night px-gutter text-paper">
            <h2 className="mx-auto grid max-w-300 grid-cols-3 text-center font-extrabold">
              {rush.figures.map(([figure, name], index) => (
                <span className={index === 2 ? "text-saffron" : ""} key={name}>
                  <span className="block text-[clamp(3.9rem,14vw,12.5rem)] leading-[0.82] tracking-[-0.055em]">
                    {figure}
                  </span>{" "}
                  <span className="mt-3 block text-[clamp(1.15rem,2.6vw,2.4rem)] tracking-[-0.03em]">
                    {name}
                  </span>
                </span>
              ))}
            </h2>
            <Rush rush={rush} />
            <div className="mx-auto mt-10 max-w-[52ch] text-center">
              <p className="text-xl leading-snug font-medium">{rush.text}</p>
              <p className="text-soft mt-4">{rush.note}</p>
            </div>
          </section>

          <section className="gable under-gable bg-cream px-gutter">
            <div className="mx-auto max-w-300">
              <Assistant assistant={assistant}>
                <div>
                  <Title text={assistant.title} />
                  <p className="mt-6 max-w-[42ch] text-xl leading-snug font-medium">
                    {assistant.text}
                  </p>
                </div>
              </Assistant>
            </div>
          </section>

          <section className="gable under-gable bg-paper px-gutter">
            <div className="mx-auto max-w-300">
              <Title text={extras.title} />
              <ul className="mt-14 grid gap-x-16 md:grid-cols-2">
                {extras.features.map(({ text, title }) => (
                  <li
                    className="border-ink/15 grid gap-1 border-t py-6 lg:grid-cols-[13rem_1fr] lg:gap-6"
                    key={title}
                  >
                    <h3 className="text-2xl leading-tight font-extrabold tracking-[-0.03em]">
                      {title}
                    </h3>
                    <p className="text-ink/80 text-lg leading-snug">{text}</p>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section
            className="gable under-gable bg-cream px-gutter"
            id="pricing"
          >
            <div className="mx-auto max-w-300">
              <Title text={pricing.title} />
              <Pricing pricing={pricing} />
            </div>
          </section>

          <section className="gable bg-saffron">
            <div className="px-gutter mx-auto flex max-w-300 flex-col items-center text-center">
              <Title
                accent="text-brick"
                className="text-display rise-in-view"
                text={final.title}
              />
              <p className="mt-7 mb-8 max-w-[38ch] text-xl leading-snug font-medium">
                {final.text}
              </p>
              <SignUp>{nav.signUp}</SignUp>
            </div>
            <div className="mt-16 overflow-x-clip">
              <City />
            </div>
          </section>
        </main>
        <footer className="bg-night px-gutter text-paper flex flex-wrap items-center justify-between gap-6 py-10">
          <Logo />
          <p className="text-soft mr-auto">{footer.tagline}</p>
          <a
            className="hover:text-saffron py-2 font-semibold"
            href={`mailto:${CONTACT_EMAIL}`}
          >
            {footer.contact}
          </a>
          <a className="hover:text-saffron py-2 font-semibold" href="/en/docs">
            Docs
          </a>
          <a
            className="hover:text-saffron py-2 font-semibold"
            href={SIGN_IN_URL}
          >
            {nav.signIn}
          </a>
          <nav aria-label={footer.language} className="flex gap-1">
            {LANGUAGES.map(([code, name]) => (
              <Link
                aria-current={code === locale ? "true" : undefined}
                className="aria-[current]:text-saffron hover:text-saffron p-2 font-semibold"
                hrefLang={code}
                key={code}
                lang={code}
                locale={code}
                to="/"
              >
                {name}
              </Link>
            ))}
          </nav>
          <LegalLinks locale={locale} />
        </footer>
      </>
    );
  });

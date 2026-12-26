import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { readLegal } from "../../lib/legal";
import type { Legal, Locale } from "../../lib/rechop";
import { useShop } from "../../lib/shop";
import type { Texts } from "../../lib/texts";
import { textsOf } from "../../lib/texts";

const HOST = {
  name: "Cloudflare, Inc.",
  address: "101 Townsend St, San Francisco, CA 94107, United States",
  phone: "+1 650 319 8930",
};

export const Route = createFileRoute("/{-$locale}/legal")({
  loader: async ({ context: { locale } }) => (await readLegal(locale)).seller,
  head: ({ match }) => ({
    meta: [
      {
        title: `${textsOf(match.context.locale).legal} · ${match.context.store.name}`,
      },
    ],
  }),
  component: LegalNotice,
});

type Seller = NonNullable<Legal["seller"]>;

const formOf = (seller: Seller, locale: Locale, texts: Texts) =>
  seller.shareCapital === null
    ? seller.legalForm
    : `${seller.legalForm}, ${texts.sellerCapital.toLowerCase()} ${new Intl.NumberFormat(
        locale,
        { style: "currency", currency: "EUR", maximumFractionDigits: 0 },
      ).format(seller.shareCapital)}`;

function LegalNotice() {
  const seller = Route.useLoaderData();
  const { locale, prefix, texts } = useShop();
  return (
    <article className="mx-auto grid max-w-3xl gap-8">
      <h1 className="text-4xl sm:text-5xl">{texts.legal}</h1>
      {seller ? (
        <dl className="grid gap-6">
          <Entry label={texts.sellerTitle}>
            <p>{seller.legalName}</p>
            <p>{formOf(seller, locale, texts)}</p>
            <p>{seller.address.line1}</p>
            {seller.address.line2 ? <p>{seller.address.line2}</p> : null}
            <p>
              {seller.address.postalCode} {seller.address.city}, France
            </p>
            <p>
              {texts.sellerSiren} {seller.siren} · {seller.registry}
            </p>
            {seller.vatNumber ? (
              <p>
                {texts.sellerVat} {seller.vatNumber}
              </p>
            ) : null}
            {seller.vatExempt ? <p>{texts.sellerVatExempt}</p> : null}
            {seller.packagingId ? (
              <p>
                {texts.sellerPackaging} {seller.packagingId}
              </p>
            ) : null}
          </Entry>
          <Entry label={texts.contact}>
            <p>
              <a className="link" href={`mailto:${seller.email}`}>
                {seller.email}
              </a>
            </p>
            <p>
              <a
                className="link"
                href={`tel:${seller.phone.replace(/[^\d+]/gu, "")}`}
              >
                {seller.phone}
              </a>
            </p>
          </Entry>
          <Entry label={texts.sellerPublisher}>
            <p>{seller.publisher}</p>
          </Entry>
          <Entry label={texts.sellerMediator}>
            <a className="link" href={seller.mediator.url} rel="noopener">
              {seller.mediator.name}
            </a>
          </Entry>
          <Entry label={texts.hostTitle}>
            <p>{HOST.name}</p>
            <p>{HOST.address}</p>
            <p>{HOST.phone}</p>
          </Entry>
        </dl>
      ) : (
        <p>{texts.sellerMissing}</p>
      )}
      <ul className="flex flex-wrap gap-x-6 gap-y-2">
        <li>
          <Link
            className="link"
            params={{ locale: prefix }}
            to="/{-$locale}/terms"
          >
            {texts.terms}
          </Link>
        </li>
        <li>
          <Link
            className="link"
            params={{ locale: prefix }}
            to="/{-$locale}/privacy"
          >
            {texts.privacy}
          </Link>
        </li>
      </ul>
    </article>
  );
}

function Entry({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="border-line grid gap-1 border-t pt-4 sm:grid-cols-[220px_1fr]">
      <dt className="text-mute text-sm font-semibold">{label}</dt>
      <dd className="grid gap-0.5">{children}</dd>
    </div>
  );
}

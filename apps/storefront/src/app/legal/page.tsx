import type { publicSeller } from "@rechop/server/modules/seller/model";
import { defineRoute, notFound } from "@teyik0/furin";
import type { ReactNode } from "react";

import { api } from "../../lib/api";
import { m } from "../../paraglide/messages";
import { HOST } from "./constants";

export const route = defineRoute("/legal/")
  .config({ mode: "isr", revalidate: 600 })
  .loader(async ({ locale, site }) => {
    const { data: store, error } = await api.stores.host({ host: site }).get();
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    const legal = await api
      .stores({ storeId: store.id })
      .legal.get({ query: { locale } });
    if (legal.error) {
      throw legal.error;
    }
    return { seller: legal.data.seller };
  })
  .head(() => ({ meta: [{ title: m.legal_meta_title() }] }))
  .page(({ locale, seller }) => (
    <div className="px-gutter mx-auto max-w-3xl pt-40" data-header="ink">
      <h1 className="text-[clamp(36px,5vw,56px)] leading-none font-light tracking-[-0.03em]">
        {m.legal_title()}
      </h1>
      {seller ? (
        <Notice locale={locale} seller={seller} />
      ) : (
        <p className="mt-10">{m.legal_missing()}</p>
      )}
    </div>
  ));

const spaced = (digits: string) => digits.replace(/\d{3}(?=\d)/gu, "$& ");

const formOf = (
  { legalForm, shareCapital }: publicSeller,
  locale: string,
): string =>
  shareCapital === null
    ? m.legal_sole_trader()
    : m.legal_company({
        form: legalForm,
        capital: new Intl.NumberFormat(locale, {
          style: "currency",
          currency: "EUR",
          maximumFractionDigits: 0,
        }).format(shareCapital),
      });

function Notice({ locale, seller }: { locale: string; seller: publicSeller }) {
  const { address, mediator } = seller;
  return (
    <dl className="mt-10 grid gap-8">
      <Entry label={m.legal_seller()}>
        <p>{seller.legalName}</p>
        <p>{formOf(seller, locale)}</p>
        <p>{address.line1}</p>
        {address.line2 ? <p>{address.line2}</p> : null}
        <p>
          {address.postalCode} {address.city}, France
        </p>
        <p>
          {m.legal_siren({
            siren: spaced(seller.siren),
            registry: seller.registry,
          })}
        </p>
        {seller.vatNumber ? (
          <p>{m.legal_vat_number({ number: seller.vatNumber })}</p>
        ) : null}
        {seller.vatExempt ? <p>{m.legal_vat_exempt()}</p> : null}
        {seller.packagingId ? (
          <p>{m.legal_packaging({ id: seller.packagingId })}</p>
        ) : null}
      </Entry>
      <Entry label={m.legal_contact()}>
        <p>
          <a className={link} href={`mailto:${seller.email}`}>
            {seller.email}
          </a>
        </p>
        <p>
          <a
            className={link}
            href={`tel:${seller.phone.replace(/[^\d+]/gu, "")}`}
          >
            {seller.phone}
          </a>
        </p>
      </Entry>
      <Entry label={m.legal_publisher()}>
        <p>{seller.publisher}</p>
      </Entry>
      <Entry label={m.legal_mediator()}>
        <p>{m.legal_mediator_detail()}</p>
        <p>
          <a className={link} href={mediator.url} rel="noopener">
            {mediator.name}
          </a>
        </p>
      </Entry>
      <Entry label={m.legal_host()}>
        <p>{HOST.name}</p>
        <p>{HOST.address}</p>
        <p>{HOST.phone}</p>
      </Entry>
    </dl>
  );
}

function Entry({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="border-line grid gap-2 border-t pt-4 sm:grid-cols-[200px_1fr]">
      <dt className="text-label uppercase">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const link = "underline underline-offset-3";

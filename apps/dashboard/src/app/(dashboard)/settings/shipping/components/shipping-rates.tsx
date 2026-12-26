import type * as CarrierModel from "@rechop/server/modules/carriers/model";
import type * as DiscountModel from "@rechop/server/modules/discounts/model";
import { paysFrenchVat } from "@rechop/server/modules/orders/vat-area";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { Button } from "@rechop/ui/components/button";
import { useQuery } from "@teyik0/furin/client";
import { Link } from "@teyik0/furin/link";
import { PencilIcon, PlusIcon } from "lucide-react";

import { ShipsNowhere, useCollects } from "../../../../../components/pickup";
import { SettingsCard } from "../../../../../components/settings-card";
import { api } from "../../../../../lib/api";
import {
  countryName,
  formatList,
  formatPrice,
} from "../../../../../lib/format";
import { useLocales } from "../../../../../lib/locales";
import { LIVE_FREE_SHIPPING } from "../constants";
import { ContactDialog } from "./contact-dialog";
import { RateDialog } from "./rate-dialog";
import { RelayCard } from "./relay-card";

type Store = StoreModel.storeListItem;

const groupsOf = ({ shipping }: Store) =>
  Object.values(
    Object.groupBy(shipping, ({ amount, maxDays }) => `${amount}:${maxDays}`),
  )
    .flatMap((rates = []) => {
      const [first] = rates;
      return first ? [{ ...first, rates }] : [];
    })
    .map(({ amount, maxDays, rates }) => ({
      amount,
      maxDays,
      countries: rates
        .map(({ country }) => country)
        .toSorted((a, b) => countryName(a).localeCompare(countryName(b))),
    }))
    .toSorted((a, b) => a.amount - b.amount || a.maxDays - b.maxDays);

const freeShippingIn = (
  { currency, id }: Store,
  discounts: DiscountModel.discountRow[],
) =>
  discounts.flatMap((discount) => {
    const minimum = discount.amounts.find(
      (amount) => amount.currency === currency,
    );
    const offered =
      (!discount.storeIds || discount.storeIds.includes(id)) &&
      (minimum || !discount.amounts.length);
    return offered
      ? [{ discount, minSubtotal: minimum?.minSubtotal ?? 0 }]
      : [];
  });

function FreeShipping({
  discounts,
  store,
}: {
  discounts: DiscountModel.discountRow[];
  store: Store;
}) {
  const { inDefault } = useLocales();
  const offers = freeShippingIn(store, discounts);
  if (!offers.length) {
    return (
      <>
        <span>No automatic free shipping</span>
        <Link
          className="text-foreground underline underline-offset-4"
          to="/discounts/new"
        >
          Create a discount
        </Link>
      </>
    );
  }
  return (
    <ul className="grid gap-1">
      {offers.map(({ discount, minSubtotal }) => (
        <li key={discount.id}>
          {minSubtotal
            ? `Free from ${formatPrice(minSubtotal, store.currency)}`
            : "Free without a minimum"}
          {" · "}
          <Link
            className="text-foreground underline underline-offset-4"
            params={{ id: discount.id }}
            to="/discounts/:id"
          >
            {inDefault(discount.name)}
          </Link>
        </li>
      ))}
    </ul>
  );
}

const replyAddress = (contactEmail: string | null, business: string | null) =>
  contactEmail ??
  (business
    ? `${business}, the email of your business on Settings › Legal.`
    : "None: a customer who replies to an order email reaches nobody.");

const nowhereNote = (collects: boolean) =>
  collects
    ? "This store sells only to customers who collect their order, until it ships to a country."
    : "This store sells nothing until it ships to a country, or a location it sells from offers order pickup.";

function StoreRates({
  alone,
  businessEmail,
  discounts,
  store,
  vatExempt,
}: {
  alone: boolean;
  businessEmail: string | null;
  discounts: DiscountModel.discountRow[];
  store: Store;
  vatExempt: boolean;
}) {
  const { data: locations = [] } = useQuery(api.locations.get.live());
  const overseas = locations.filter(
    ({ address, id }) =>
      !vatExempt &&
      address &&
      store.locations.includes(id) &&
      !paysFrenchVat(address),
  );
  const groups = groupsOf(store);
  const collects = useCollects(store);
  return (
    <SettingsCard
      action={
        <div className="flex items-center gap-2">
          {groups.length ? null : <ShipsNowhere store={store} />}
          <RateDialog
            store={store}
            trigger={
              <Button size="sm" type="button" variant="outline">
                <PlusIcon data-icon="inline-start" />
                Add Countries
              </Button>
            }
          />
        </div>
      }
      description={
        groups.length
          ? `Paid once per order, in ${store.currency}.`
          : nowhereNote(collects)
      }
      footer={<FreeShipping discounts={discounts} store={store} />}
      title={alone ? "Rates" : store.name}
    >
      {groups.length ? (
        <ul className="divide-y border-t">
          {groups.map(({ amount, countries, maxDays }) => (
            <li
              className="flex items-center gap-4 px-4 py-3"
              key={`${amount}:${maxDays}`}
            >
              <span className="grid min-w-0 flex-1 gap-0.5 text-sm text-pretty">
                {formatList(countries.map(countryName))}
                <span className="text-muted-foreground text-xs">
                  Delivered within {maxDays} {maxDays === 1 ? "day" : "days"}
                </span>
              </span>
              <span className="text-sm font-medium tabular-nums">
                {amount ? formatPrice(amount, store.currency) : "Free"}
              </span>
              <RateDialog
                group={{ amount, countries, maxDays }}
                store={store}
                trigger={
                  <Button
                    aria-label={`Edit the rate of ${formatList(countries.map(countryName))}`}
                    size="icon-sm"
                    title="Edit"
                    type="button"
                    variant="ghost"
                  >
                    <PencilIcon />
                  </Button>
                }
              />
            </li>
          ))}
        </ul>
      ) : null}
      {groups.length && overseas.length ? (
        <p
          className="text-warning border-t px-4 py-3 text-sm text-pretty"
          role="status"
        >
          Nothing ships for now: your business charges VAT, and this store sells
          the stock of {formatList(overseas.map(({ name }) => name))}, outside
          mainland France and Monaco, whose VAT Rechop does not compute. Take it
          out of the store in{" "}
          <Link
            className="underline underline-offset-4"
            to="/settings/locations"
          >
            Settings › Locations
          </Link>{" "}
          to ship again.
        </p>
      ) : null}
      {store.shipping.some(({ country }) => country === "GB") ? (
        <p
          className="text-warning border-t px-4 py-3 text-sm text-pretty"
          role="status"
        >
          United Kingdom: for a parcel worth £135 or less, British VAT is due
          from your first sale, and you must register there to pay it. Rechop
          does not compute it. Ask your accountant, or take this country off.
        </p>
      ) : null}
      <div className="flex items-center gap-4 border-t px-4 py-3">
        <p className="grid min-w-0 flex-1 gap-0.5 text-sm">
          <span className="font-medium">Reply address</span>
          <span className="text-muted-foreground text-pretty wrap-anywhere">
            {replyAddress(store.contactEmail, businessEmail)}
          </span>
        </p>
        <ContactDialog
          store={store}
          trigger={
            store.contactEmail ? (
              <Button
                aria-label="Edit the reply address"
                size="icon-sm"
                title="Edit"
                type="button"
                variant="ghost"
              >
                <PencilIcon />
              </Button>
            ) : (
              <Button size="sm" type="button" variant="outline">
                Add
              </Button>
            )
          }
        />
      </div>
    </SettingsCard>
  );
}

export function ShippingRates({
  account,
  businessEmail,
  canManage,
  vatExempt,
}: {
  account: CarrierModel.carrierAccount | null;
  businessEmail: string | null;
  canManage: boolean;
  vatExempt: boolean;
}) {
  const { data: stores = [] } = useQuery(api.stores.get.live());
  const { data: discounts = [] } = useQuery(
    api.discounts.get.live({ query: LIVE_FREE_SHIPPING }),
  );
  return (
    <>
      <p className="text-muted-foreground max-w-prose text-sm text-pretty">
        Where {stores.length > 1 ? "each store ships" : "your store ships"}, and
        what a customer pays for it, and the longest it takes. Customers read it
        before they pay. You cannot ship to a country without a rate.
      </p>
      <div className="grid max-w-3xl gap-4">
        {stores.map((store) => (
          <StoreRates
            alone={stores.length === 1}
            businessEmail={businessEmail}
            discounts={discounts}
            key={store.id}
            store={store}
            vatExempt={vatExempt}
          />
        ))}
        <RelayCard account={account} canManage={canManage} stores={stores} />
      </div>
    </>
  );
}

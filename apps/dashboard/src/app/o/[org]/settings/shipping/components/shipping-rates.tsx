import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type * as DiscountModel from "@rechop/server/modules/discounts/model";
import type * as LocationModel from "@rechop/server/modules/locations/model";
import { paysFrenchVat } from "@rechop/server/modules/orders/vat-area";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { Button } from "@rechop/ui/components/button";
import { useQuery } from "@teyik0/furin/client";
import { PencilIcon, PlusIcon } from "lucide-react";

import { Link } from "../../../../../../components/link";
import { ShipsNowhere, useCollects } from "../../../../../../components/pickup";
import { SettingsCard } from "../../../../../../components/settings-card";
import { api } from "../../../../../../lib/api";
import {
  countryName,
  formatList,
  formatPrice,
  plural,
} from "../../../../../../lib/format";
import { useLocales } from "../../../../../../lib/locales";
import { m } from "../../../../../../paraglide/messages";
import {
  readyFields,
  readyLabel,
} from "../../locations/components/location-draft";
import { LIVE_FREE_SHIPPING } from "../constants";
import { ContactDialog } from "./contact-dialog";
import { RateDialog } from "./rate-dialog";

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
        <span>{m.settings_free_none()}</span>
        <Link
          className="text-foreground underline underline-offset-4"
          to="/discounts/new"
        >
          {m.settings_free_create()}
        </Link>
      </>
    );
  }
  return (
    <ul className="grid gap-1">
      {offers.map(({ discount, minSubtotal }) => (
        <li key={discount.id}>
          {minSubtotal
            ? m.settings_free_from({
                amount: formatPrice(minSubtotal, store.currency),
              })
            : m.settings_free_always()}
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
    ? m.settings_reply_business({ email: business })
    : m.settings_reply_none());

function PickupLocation({
  location: { id, name, pickup },
}: {
  location: LocationModel.locationResult;
}) {
  return (
    <li className="flex items-center gap-4 border-t px-4 py-3">
      <p className="grid min-w-0 flex-1 gap-0.5 text-sm">
        <span className="font-medium wrap-anywhere">
          {m.settings_pickup_at({ location: name })}
        </span>
        <span className="text-muted-foreground text-pretty">
          {pickup
            ? readyLabel(readyFields(pickup.readyMinutes))
            : m.settings_pickup_off()}
        </span>
      </p>
      {pickup ? (
        <Button
          aria-label={m.settings_pickup_edit({ location: name })}
          nativeButton={false}
          render={<Link params={{ id }} to="/settings/locations/:id" />}
          size="icon-sm"
          title={m.common_edit()}
          variant="ghost"
        >
          <PencilIcon />
        </Button>
      ) : (
        <Button
          nativeButton={false}
          render={<Link params={{ id }} to="/settings/locations/:id" />}
          size="sm"
          variant="outline"
        >
          {m.settings_pickup_offer()}
        </Button>
      )}
    </li>
  );
}

const nowhereNote = (collects: boolean) =>
  collects ? m.settings_rates_none_collect() : m.settings_rates_none();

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
  const sold = locations.filter(({ id }) => store.locations.includes(id));
  const overseas = sold.filter(
    ({ address }) => !vatExempt && address && !paysFrenchVat(address),
  );
  const groups = groupsOf(store);
  const collects = useCollects(store);
  return (
    <SettingsCard
      action={
        <div className="flex flex-col items-end gap-2 sm:flex-row sm:items-center">
          {groups.length ? null : <ShipsNowhere store={store} />}
          <RateDialog
            store={store}
            trigger={
              <Button size="sm" type="button" variant="outline">
                <PlusIcon data-icon="inline-start" />
                {m.settings_rates_add()}
              </Button>
            }
          />
        </div>
      }
      description={
        groups.length
          ? m.settings_rates_note({ currency: store.currency })
          : nowhereNote(collects)
      }
      footer={<FreeShipping discounts={discounts} store={store} />}
      title={alone ? m.settings_rates() : store.name}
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
                  {m.settings_rate_days(plural(maxDays))}
                </span>
              </span>
              <span className="text-sm font-medium tabular-nums">
                {amount
                  ? formatPrice(amount, store.currency)
                  : m.settings_rate_free()}
              </span>
              <RateDialog
                group={{ amount, countries, maxDays }}
                store={store}
                trigger={
                  <Button
                    aria-label={m.settings_rate_edit_of({
                      countries: formatList(countries.map(countryName)),
                    })}
                    size="icon-sm"
                    title={m.common_edit()}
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
          <ParaglideMessage
            inputs={{ locations: formatList(overseas.map(({ name }) => name)) }}
            markup={{
              link: ({ children }) => (
                <Link
                  className="underline underline-offset-4"
                  to="/settings/locations"
                >
                  {children}
                </Link>
              ),
            }}
            message={m.settings_rates_overseas}
          />
        </p>
      ) : null}
      {store.shipping.some(({ country }) => country === "GB") ? (
        <p
          className="text-warning border-t px-4 py-3 text-sm text-pretty"
          role="status"
        >
          {m.settings_rates_uk()}
        </p>
      ) : null}
      <ul>
        {sold.map((location) => (
          <PickupLocation key={location.id} location={location} />
        ))}
      </ul>
      <div className="flex items-center gap-4 border-t px-4 py-3">
        <p className="grid min-w-0 flex-1 gap-0.5 text-sm">
          <span className="font-medium">{m.settings_reply()}</span>
          <span className="text-muted-foreground text-pretty wrap-anywhere">
            {replyAddress(store.contactEmail, businessEmail)}
          </span>
        </p>
        <ContactDialog
          store={store}
          trigger={
            store.contactEmail ? (
              <Button
                aria-label={m.settings_reply_edit()}
                size="icon-sm"
                title={m.common_edit()}
                type="button"
                variant="ghost"
              >
                <PencilIcon />
              </Button>
            ) : (
              <Button size="sm" type="button" variant="outline">
                {m.settings_reply_add()}
              </Button>
            )
          }
        />
      </div>
    </SettingsCard>
  );
}

export function ShippingRates({
  businessEmail,
  vatExempt,
}: {
  businessEmail: string | null;
  vatExempt: boolean;
}) {
  const { data: stores = [] } = useQuery(api.stores.get.live());
  const { data: discounts = [] } = useQuery(
    api.discounts.get.live({ query: LIVE_FREE_SHIPPING }),
  );
  return (
    <>
      <p className="text-muted-foreground max-w-prose text-sm text-pretty">
        {stores.length > 1
          ? m.settings_rates_intro_many()
          : m.settings_rates_intro_one()}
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
      </div>
    </>
  );
}

import type { Data, Quote } from "@rechop/sdk";
import { useCheckout } from "@rechop/sdk/react";
import type { languageCode } from "@rechop/server/modules/locales/model";
import type { country } from "@rechop/server/modules/stores/model";
import { useNavigate } from "@teyik0/furin/link";
import { useEffect, useState } from "react";

import { useOrders, useShopper } from "../../../components/shopper";
import { sentences } from "../../../lib/refusals";
import { rememberCountry } from "../../../lib/shipping";
import { m } from "../../../paraglide/messages";
import { Checkout, failureOf } from "./checkout";

const LAST_SHIPPED = { delivery: "HOME", guest: false, take: 1 } as const;
const INLINE = new Set(["ADDRESS_UNCONFIRMED", "PICKUP_TIME_GONE"]);

export function ShopCheckout({
  locale,
  rates,
  remembered,
  termsId,
}: {
  locale: languageCode;
  rates: Data<"profile">["shipping"];
  remembered: country | undefined;
  termsId: string;
}) {
  const navigate = useNavigate();
  const { customer, rechop, unread } = useShopper();
  const shipped = useOrders(LAST_SHIPPED);
  const last = shipped?.[0]?.delivery;
  const checkout = useCheckout(rechop, {
    country: remembered,
    locale,
    store: { shipping: rates },
    termsId,
    messages: sentences(),
    pages: {
      thanks: `/${locale}/checkout/success`,
      cart: `/${locale}/cart`,
      withdrawal: `/${locale}/withdrawal`,
    },
  });
  const { failed, pending, quote, refusal, ship } = checkout;
  const [shown, setShown] = useState<Quote>();
  const [contact, setContact] = useState({ email: "", name: "" });
  if (quote && quote !== shown && (shown || !quote.blockedBy)) {
    setShown(quote);
  }

  const gone =
    !pending &&
    (shown ? !(quote || failed) : !quote || Boolean(quote.blockedBy));
  useEffect(() => {
    if (gone) {
      navigate({ to: "/cart", replace: true });
    }
  }, [gone, navigate]);

  if (!shown || shipped === undefined) {
    return <Waiting unread={unread} />;
  }
  return (
    <Checkout
      cart={shown}
      collecting={checkout.method === "PICKUP"}
      contact={customer ? undefined : contact}
      countries={checkout.countries}
      error={
        failed && failed.message !== refusal?.message
          ? failed.message
          : undefined
      }
      failure={
        refusal && !INLINE.has(refusal.code ?? "")
          ? failureOf(refusal.code, refusal.message)
          : undefined
      }
      leaving={checkout.leaving}
      name={customer?.name ?? undefined}
      onCollect={checkout.collect}
      onContact={setContact}
      onOrder={async ({ delivery }, typed) => {
        const buyer = customer ? { name: typed.name || undefined } : typed;
        checkout.accept(true);
        if (delivery?.method === "PICKUP") {
          checkout.pickTime(delivery.at);
        }
        if (delivery?.method === "HOME") {
          const { country: _, ...address } = delivery.address;
          await checkout.order({ ...buyer, address });
          return;
        }
        await checkout.order(buyer);
      }}
      onShip={(chosen) => {
        rememberCountry(chosen);
        ship(chosen);
      }}
      pending={pending}
      place={checkout.locationId ?? shown.pickup?.id}
      saved={last?.method === "HOME" ? last.address : null}
      shipped={checkout.country}
      termsId={checkout.termsId ?? termsId}
      unconfirmed={checkout.confirming}
    />
  );
}

function Waiting({ unread }: { unread: boolean }) {
  return (
    <section
      aria-busy
      aria-labelledby="titre"
      className="px-gutter grid min-h-svh content-start gap-6 pt-30 md:pt-36"
      data-header="ink"
    >
      <h1
        className="text-[clamp(40px,6vw,72px)]/none font-light tracking-[-0.035em]"
        id="titre"
      >
        {m.checkout_title()}
      </h1>
      {unread ? (
        <p className="text-mute text-sm" role="status">
          {m.account_unread()}
        </p>
      ) : null}
    </section>
  );
}

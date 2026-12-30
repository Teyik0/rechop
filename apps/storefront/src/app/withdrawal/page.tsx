import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { TAKE_MAX } from "@rechop/server/modules/constants";
import { defineRoute, notFound } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import { useState } from "react";

import { useOrders, useShopper } from "../../components/shopper";
import { api } from "../../lib/api";
import { lineName } from "../../lib/order-line";
import { m } from "../../paraglide/messages";
import { Withdrawal } from "./components/withdrawal";

export const route = defineRoute("/withdrawal/")
  .config({
    mode: "ssr",
    query: t.Object({ order: t.Optional(t.String()) }),
  })
  .loader(async ({ site }) => {
    const { data: store, error } = await api.stores.host({ host: site }).get();
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    return { storeId: store.id };
  })
  .head(() => ({
    meta: [
      { title: m.withdrawal_meta_title() },
      { name: "description", content: m.withdrawal_meta_description() },
    ],
  }))
  .page(({ query: { order }, storeId }) => (
    <div className="px-gutter mx-auto max-w-3xl pt-40" data-header="ink">
      <Prefilled order={order} storeId={storeId} />
      <p className="text-mute mt-10 text-[13px]">
        <ParaglideMessage
          inputs={{}}
          markup={{
            a: ({ children }) => (
              <Link
                className="text-ink underline underline-offset-3"
                to="/legal"
              >
                {children}
              </Link>
            ),
          }}
          message={m.withdrawal_contact}
        />
      </p>
    </div>
  ));

const WITHDRAWABLE = { take: TAKE_MAX };

function Prefilled({ order, storeId }: { order?: string; storeId: string }) {
  const { customer, unread } = useShopper();
  const read = useOrders(WITHDRAWABLE);
  const [alone, setAlone] = useState(false);
  if (unread && !alone) {
    setAlone(true);
  }
  if (read === undefined && !alone) {
    return <div aria-busy="true" className="min-h-[60svh]" />;
  }
  const known = alone ? null : customer;
  const orders = alone ? null : read;
  return (
    <Withdrawal
      customer={{ email: known?.email ?? "", name: known?.name ?? "" }}
      key={`${order}:${known?.id}`}
      order={order}
      orders={(orders ?? [])
        .filter(({ withdrawable }) => withdrawable)
        .map(({ createdAt, items, number, withdrawnAt }) => ({
          createdAt,
          items: items.map((line) => ({
            id: line.id,
            name: lineName(line),
            perishable: line.perishable,
            quantity: line.quantity,
          })),
          number,
          withdrawnAt,
        }))}
      storeId={storeId}
    />
  );
}

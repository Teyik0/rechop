import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect } from "react";

import { closeOrder } from "../../lib/cart";
import { formatMoment } from "../../lib/format";
import { rechop, STORE_ID } from "../../lib/rechop";
import { useShop } from "../../lib/shop";
import { textsOf } from "../../lib/texts";

export const Route = createFileRoute("/{-$locale}/thanks")({
  validateSearch: (search: Record<string, unknown>): { session_id?: string } =>
    typeof search.session_id === "string"
      ? { session_id: search.session_id }
      : {},
  loaderDeps: ({ search }) => ({ sessionId: search.session_id }),
  loader: async ({ deps: { sessionId } }) => {
    if (!sessionId) {
      return { found: false as const };
    }
    const { data, error } = await rechop.POST(
      "/stores/{storeId}/checkout/return",
      {
        params: { path: { storeId: STORE_ID } },
        body: { sessionId },
      },
    );
    if (error?.status === 404 || error?.status === 422) {
      return { found: false as const };
    }
    if (error) {
      throw new Error(error.detail ?? error.title);
    }
    return { found: true as const, order: data };
  },
  head: ({ match }) => ({
    meta: [
      {
        title: `${textsOf(match.context.locale).thanksPaid} · ${match.context.store.name}`,
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Thanks,
});

function Thanks() {
  const answer = Route.useLoaderData();
  const order = answer.found ? answer.order : undefined;
  const { locale, prefix, texts } = useShop();
  const paid = order?.status === "PAID";
  useEffect(() => {
    if (order?.status === "PAID") {
      closeOrder(order.orderId);
    }
  }, [order]);
  const title = () => {
    if (!order) {
      return texts.thanksUnknown;
    }
    if (paid) {
      return texts.thanksPaid;
    }
    return order.status === "PENDING"
      ? texts.thanksPending
      : texts.thanksClosed;
  };
  const detail = () => {
    if (!order) {
      return texts.thanksUnknownHint;
    }
    if (paid) {
      return texts.thanksEmail;
    }
    return order.status === "PENDING"
      ? texts.thanksPendingHint
      : texts.thanksClosedHint;
  };
  return (
    <section className="border-line bg-card mx-auto grid max-w-2xl gap-4 rounded-(--radius-box) border p-8 sm:p-12">
      {order ? (
        <p className="text-mute text-sm tabular-nums">
          {texts.orderNumber(order.orderNumber)}
        </p>
      ) : null}
      <h1 className="text-4xl">{title()}</h1>
      {paid && order.deliveryMethod === "PICKUP" && order.pickupAt ? (
        <p className="text-lg font-semibold">
          {texts.thanksPickup(
            formatMoment(order.pickupAt, locale, order.timeZone ?? undefined),
          )}
        </p>
      ) : null}
      <p>{detail()}</p>
      <Link
        className="button w-fit"
        params={{ locale: prefix }}
        to="/{-$locale}"
      >
        {texts.keepShopping}
      </Link>
    </section>
  );
}

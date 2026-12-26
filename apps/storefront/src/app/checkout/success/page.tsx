import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { defineRoute, notFound } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import type { ReactNode } from "react";
import { useEffect } from "react";

import { api, shopHeaders } from "../../../lib/api";
import { authClient } from "../../../lib/auth";
import { closeGuestOrder } from "../../../lib/cart";
import { formatPickup } from "../../../lib/format";
import { ghost, solid, textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";

export const route = defineRoute("/checkout/success/")
  .config({
    mode: "ssr",
    query: t.Object({
      session_id: t.Optional(t.String({ minLength: 1, maxLength: 255 })),
    }),
  })
  .loader(async ({ headers, log, query, site }) => {
    if (!query.session_id) {
      return NOT_READ;
    }
    const { data: store, error } = await api.stores.host({ host: site }).get();
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    const [returned, session] = await Promise.all([
      api
        .stores({ storeId: store.id })
        .checkout.return.post(
          { sessionId: query.session_id },
          { headers: shopHeaders(site) },
        ),
      authClient.getSession({
        fetchOptions: { headers: { cookie: headers.cookie ?? "" } },
      }),
    ]);
    if (returned.error) {
      if (returned.error.status === 404) {
        notFound();
      }
      log.warn("The returned order could not be read", {
        checkout: { status: returned.error.status },
      });
      return NOT_READ;
    }
    const { deliveryMethod, orderId, orderNumber, pickupAt, status, timeZone } =
      returned.data;
    return {
      orderId,
      orderNumber,
      pickup: pickupAt && timeZone ? { at: pickupAt, timeZone } : null,
      signedIn: Boolean(session.data),
      text: status === "PAID" ? PAID[deliveryMethod] : status,
    };
  })
  .head(({ text }) => ({
    meta: [
      { title: TEXTS[text].metaTitle() },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ orderId, orderNumber, pickup, signedIn, text }) => {
    const paid = text === "PAID" || text === "COLLECT" || text === "RELAY";
    useEffect(() => {
      if (paid && orderId) {
        closeGuestOrder(orderId);
      }
    }, [orderId, paid]);
    const { detail, eyebrow, title } = TEXTS[text];
    return (
      <section
        aria-labelledby="merci"
        className="px-gutter pt-30 md:pt-36"
        data-header="ink"
      >
        <div className="fog grid gap-4 bg-(image:--spot-cat) px-6 py-14 md:px-12 md:py-20">
          <p className="text-label uppercase opacity-80">{eyebrow()}</p>
          <h1
            className="text-[clamp(40px,6vw,72px)]/none font-light tracking-[-0.035em] text-balance"
            id="merci"
          >
            {title()}
          </h1>
          {orderNumber ? (
            <p className="text-[17px] tabular-nums">
              {m.checkout_success_number({ number: orderNumber })}
            </p>
          ) : null}
          {text === "COLLECT" && pickup ? (
            <p className="text-[17px] font-medium tabular-nums">
              {m.checkout_collect_at({
                time: formatPickup(pickup.at, pickup.timeZone),
              })}
            </p>
          ) : null}
          <p className="text-ink/80 max-w-[52ch]">{detail()}</p>
          {paid && !signedIn ? (
            <p className="text-ink/80 max-w-[52ch]">
              <ParaglideMessage
                markup={{ signUp: SignUp }}
                message={m.checkout_success_account}
              />
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3 pt-2">
            {signedIn ? (
              <Link className={solid} hash="orders" to="/account">
                {m.checkout_success_track()}
              </Link>
            ) : null}
            <Link className={signedIn ? ghost : solid} to="/collection">
              {m.checkout_success_continue()}
            </Link>
          </div>
        </div>
      </section>
    );
  });

const NOT_READ = {
  orderId: null,
  orderNumber: null,
  pickup: null,
  signedIn: true,
  text: "PENDING" as const,
};

const SignUp = ({ children }: { children?: ReactNode }) => (
  <Link className={textLink} to="/sign-up">
    {children}
  </Link>
);

const CLOSED = {
  detail: m.checkout_closed_detail,
  eyebrow: m.checkout_closed_eyebrow,
  metaTitle: m.checkout_closed_meta_title,
  title: m.checkout_closed_title,
};

const PAID = { HOME: "PAID", PICKUP: "COLLECT", RELAY: "RELAY" } as const;

const TEXTS = {
  COLLECT: {
    detail: m.checkout_collect_detail,
    eyebrow: m.checkout_success_eyebrow,
    metaTitle: m.checkout_success_meta_title,
    title: m.checkout_collect_title,
  },
  PAID: {
    detail: m.checkout_success_detail,
    eyebrow: m.checkout_success_eyebrow,
    metaTitle: m.checkout_success_meta_title,
    title: m.checkout_success_title,
  },
  RELAY: {
    detail: m.checkout_relay_detail,
    eyebrow: m.checkout_success_eyebrow,
    metaTitle: m.checkout_success_meta_title,
    title: m.checkout_success_title,
  },
  PENDING: {
    detail: m.checkout_pending_detail,
    eyebrow: m.checkout_pending_eyebrow,
    metaTitle: m.checkout_pending_meta_title,
    title: m.checkout_pending_title,
  },
  CANCELLED: CLOSED,
  REFUNDED: CLOSED,
};

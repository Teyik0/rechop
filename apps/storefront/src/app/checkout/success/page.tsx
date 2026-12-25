import { defineRoute, notFound } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";

import { api, shopHeaders } from "../../../lib/api";
import { ghost, solid } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";

export const route = defineRoute("/checkout/success/")
  .config({
    mode: "ssr",
    query: t.Object({
      session_id: t.Optional(t.String({ minLength: 1, maxLength: 255 })),
    }),
  })
  .loader(async ({ log, query, site }) => {
    if (!query.session_id) {
      return { text: "PENDING" as const };
    }
    const { data: store, error } = await api.stores.host({ host: site }).get();
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    const returned = await api
      .stores({ storeId: store.id })
      .checkout.return.post(
        { sessionId: query.session_id },
        { headers: shopHeaders(site) },
      );
    if (returned.error) {
      if (returned.error.status === 404) {
        notFound();
      }
      log.warn("The returned order could not be read", {
        checkout: { status: returned.error.status },
      });
      return { text: "PENDING" as const };
    }
    const { deliveryMethod, status } = returned.data;
    return {
      text:
        status === "PAID" && deliveryMethod === "PICKUP"
          ? ("COLLECT" as const)
          : status,
    };
  })
  .head(({ text }) => ({
    meta: [
      { title: TEXTS[text].metaTitle() },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ text }) => {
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
          <p className="text-ink/80 max-w-[52ch]">{detail()}</p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link className={solid} hash="orders" to="/account">
              {m.checkout_success_track()}
            </Link>
            <Link className={ghost} to="/collection">
              {m.checkout_success_continue()}
            </Link>
          </div>
        </div>
      </section>
    );
  });

const CLOSED = {
  detail: m.checkout_closed_detail,
  eyebrow: m.checkout_closed_eyebrow,
  metaTitle: m.checkout_closed_meta_title,
  title: m.checkout_closed_title,
};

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
  PENDING: {
    detail: m.checkout_pending_detail,
    eyebrow: m.checkout_pending_eyebrow,
    metaTitle: m.checkout_pending_meta_title,
    title: m.checkout_pending_title,
  },
  CANCELLED: CLOSED,
  REFUNDED: CLOSED,
};

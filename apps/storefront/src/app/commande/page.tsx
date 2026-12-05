import type { orderResult } from "@spice-world/server/modules/orders/model";
import { defineRoute } from "@teyik0/furin";
import { LockIcon } from "lucide-react";
import { useActionState } from "react";

import { api, authClient } from "../../lib/api";
import { cartError, countOf } from "../../lib/cart";
import { formatPrice } from "../../lib/format";
import { btn, field, textLink } from "../../lib/styles";
import { LISTED } from "../compte/components/orders";
import { Totals } from "../panier/components/summary";

export const route = defineRoute("/commande/")
  .config({ mode: "ssr" })
  .loader(async ({ headers, redirect }) => {
    const cookie = { cookie: headers.cookie ?? "" };
    const [cart, session] = await Promise.all([
      api.account.cart.get({ headers: cookie }),
      authClient.getSession({ fetchOptions: { headers: cookie } }),
    ]);
    if (cart.error?.status === 401) {
      throw redirect("/connexion?retour=/commande");
    }
    if (cart.error) {
      throw cart.error;
    }
    if (session.error) {
      throw new Error(session.error.message);
    }
    if (cart.data.blockedBy) {
      throw redirect("/panier");
    }
    const last = await api.orders.get({
      query: { status: LISTED, take: 1, userId: session.data?.user.id ?? "" },
      headers: cookie,
    });
    return {
      cart: cart.data,
      name: session.data?.user.name,
      saved: last.data?.[0]?.shippingAddress ?? null,
    };
  })
  .head(() => ({
    meta: [
      { title: "Commande — Spice World" },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ cart, name, saved }) => (
    <section
      aria-labelledby="titre"
      className="px-gutter grid gap-10 pt-30 md:grid-cols-[minmax(0,7fr)_minmax(320px,4fr)] md:gap-14 md:pt-36"
      data-header="ink"
    >
      <div className="grid content-start gap-8">
        <header className="border-ink grid gap-2 border-b pb-5">
          <p className="text-label uppercase opacity-80">
            Étape 1 sur 2 · Paiement ensuite
          </p>
          <h1
            className="text-[clamp(40px,6vw,72px)]/none font-light tracking-[-0.035em]"
            id="titre"
          >
            Livraison
          </h1>
        </header>
        <Address name={name} saved={saved} />
      </div>
      <aside
        aria-labelledby="recap"
        className="fog bg-night text-soft grid gap-6 p-6 md:sticky md:top-6 md:self-start md:p-8"
      >
        <h2 className="text-label text-pebble uppercase" id="recap">
          {countOf(cart.lines)}{" "}
          {countOf(cart.lines) > 1 ? "articles" : "article"}
        </h2>
        <ul className="grid gap-2.5 text-[15px]">
          {cart.lines.map((line) => (
            <li
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-4"
              key={line.variantId}
            >
              <span>
                {line.productName}
                <span className="text-pebble">
                  {line.variantName ? ` · ${line.variantName}` : null} ×{" "}
                  {line.quantity}
                </span>
              </span>
              <span className="tabular-nums">
                {formatPrice(line.totalPrice)}
              </span>
            </li>
          ))}
        </ul>
        <Totals cart={cart} />
        <a className={`${textLink} text-pebble`} href="/panier">
          Modifier le panier
        </a>
      </aside>
    </section>
  ));

const FIELDS = [
  ["name", "Nom complet", "shipping name", 200],
  ["line1", "Adresse", "shipping address-line1", 200],
  ["line2", "Complément (facultatif)", "shipping address-line2", 200],
  ["postalCode", "Code postal", "shipping postal-code", 20],
  ["city", "Ville", "shipping address-level2", 200],
] as const;

function Address({
  name,
  saved,
}: {
  name?: string;
  saved: orderResult["shippingAddress"];
}) {
  const [state, pay, pending] = useActionState<
    {
      draft?: Record<(typeof FIELDS)[number][0], string>;
      error?: string;
      fix?: boolean;
    },
    FormData
  >(async (_, form) => {
    const text = (key: (typeof FIELDS)[number][0]) => String(form.get(key));
    const draft = {
      name: text("name"),
      line1: text("line1"),
      line2: text("line2"),
      postalCode: text("postalCode"),
      city: text("city"),
    };
    const { line2, ...address } = draft;
    const { data, error: refused } = await api.account.cart.checkout.post({
      shippingAddress: {
        ...address,
        ...(line2 ? { line2 } : {}),
        country: "FR",
      },
    });
    if (refused) {
      const code = "code" in refused.value ? refused.value.code : undefined;
      return {
        draft,
        error: cartError(code),
        fix: code !== undefined && code !== "STRIPE_UNAVAILABLE",
      };
    }
    if (!data.checkoutUrl) {
      return { draft, error: cartError("STRIPE_UNAVAILABLE") };
    }
    window.location.assign(data.checkoutUrl);
    return { draft };
  }, {});
  return (
    <form action={pay} className="grid max-w-[560px] gap-5">
      {FIELDS.map(([key, label, autoComplete, maxLength]) => (
        <label
          className={`grid gap-1.5 ${key === "postalCode" ? "sm:max-w-48" : ""}`}
          key={key}
        >
          <span className="text-label uppercase">{label}</span>
          <input
            autoComplete={autoComplete}
            className={field}
            defaultValue={
              state.draft?.[key] ??
              saved?.[key] ??
              (key === "name" ? name : undefined)
            }
            maxLength={maxLength}
            name={key}
            required={key !== "line2"}
          />
        </label>
      ))}
      <p className="text-mute text-[13px]">
        Livraison en France uniquement, expédiée sous 48&nbsp;h.
      </p>
      {state.error && !pending ? (
        <p className="text-ember text-[13px]" role="alert">
          {state.error}{" "}
          {state.fix ? (
            <a className={textLink} href="/panier">
              Corriger le panier
            </a>
          ) : null}
        </p>
      ) : null}
      <button
        className={`${btn} bg-ink text-soft min-h-12 gap-2 disabled:cursor-wait disabled:opacity-60`}
        disabled={pending}
        type="submit"
      >
        <LockIcon aria-hidden="true" className="size-3.5 shrink-0" />
        {pending ? "Redirection vers Stripe…" : "Payer avec Stripe"}
      </button>
    </form>
  );
}

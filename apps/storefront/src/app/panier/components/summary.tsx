import type { cart as Cart } from "@spice-world/server/modules/carts/model";
import type { languageCode } from "@spice-world/server/modules/locales/model";
import { FREE_SHIPPING_ABOVE } from "@spice-world/server/modules/orders/constants";
import { LockIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useActionState } from "react";

import { api } from "../../../lib/api";
import { CART_CHANGE, cartError, codeOf } from "../../../lib/cart";
import { formatPrice, freeShippingAbove } from "../../../lib/format";
import { btn, field } from "../../../lib/styles";

const light = `${btn} bg-soft text-ink not-disabled:hover:bg-bone disabled:cursor-not-allowed disabled:opacity-45`;
const alert =
  "flex gap-2 text-[13px] before:mt-[7px] before:size-[7px] before:shrink-0 before:rounded-full before:bg-flare";

const blocker = (cart: Cart) => {
  if (cart.lines.some(({ issue }) => issue)) {
    return "Certains articles demandent votre attention avant le paiement.";
  }
  if (cart.discount?.problem) {
    return cart.discount.missing === null
      ? "Retirez le code promo pour continuer."
      : "Complétez le panier ou retirez le code pour continuer.";
  }
  return cart.blockedBy && "Ce panier ne peut pas être commandé en l’état.";
};

export function CheckoutLink({
  cart,
  children,
  pending,
  signedIn,
}: {
  cart: Cart;
  children: ReactNode;
  pending: boolean;
  signedIn: boolean;
}) {
  if (!signedIn) {
    return (
      <a className={light} href="/connexion?retour=/panier">
        {children}
      </a>
    );
  }
  const blocked = Boolean(blocker(cart));
  return blocked || pending ? (
    <button
      aria-describedby={blocked ? "bloque" : undefined}
      className={`${light} gap-2`}
      disabled
      type="button"
    >
      {children}
    </button>
  ) : (
    <a className={`${light} gap-2`} href="/commande">
      {children}
    </a>
  );
}

export function Summary({
  cart,
  locale,
  pending,
  signedIn,
}: {
  cart: Cart;
  locale: languageCode;
  pending: boolean;
  signedIn: boolean;
}) {
  const blocked = blocker(cart);
  return (
    <aside
      aria-labelledby="recap"
      className="fog bg-night text-soft grid gap-6 p-6 md:sticky md:top-6 md:self-start md:p-8"
    >
      <h2 className="text-label text-pebble uppercase" id="recap">
        Récapitulatif
      </h2>
      <Shipping cart={cart} />
      {signedIn ? (
        <Discount
          discount={cart.discount}
          key={cart.discount?.code}
          locale={locale}
        />
      ) : (
        <p className="text-pebble text-[13px]">
          Les codes promo s’appliquent une fois connecté.
        </p>
      )}
      <Totals cart={cart} />
      {signedIn ? (
        <div className="grid gap-2.5">
          {blocked ? (
            <p className={alert} id="bloque" role="status">
              {blocked}
            </p>
          ) : null}
          <CheckoutLink cart={cart} pending={pending} signedIn>
            <LockIcon aria-hidden="true" className="size-3.5 shrink-0" />
            Passer au paiement
          </CheckoutLink>
          <p className="text-pebble text-[13px]">
            Paiement sécurisé par Stripe. Retours sous 30&nbsp;jours.
          </p>
        </div>
      ) : (
        <div className="grid gap-2.5">
          <CheckoutLink cart={cart} pending={pending} signedIn={false}>
            Se connecter pour commander
          </CheckoutLink>
          <a
            className={`${btn} border-soft/40 hover:border-soft border`}
            href="/inscription?retour=/panier"
          >
            Créer un compte
          </a>
          <p className="text-pebble text-[13px]">
            Vos articles sont gardés sur cet appareil. À la connexion, ils
            rejoignent le panier de votre compte.
          </p>
        </div>
      )}
    </aside>
  );
}

export function Totals({ cart }: { cart: Cart }) {
  return (
    <dl className="border-soft/18 grid grid-cols-[1fr_auto] gap-y-2.5 border-t pt-5 text-[15px] tabular-nums">
      <dt>Sous-total</dt>
      <dd className="text-right">{formatPrice(cart.subtotalAmount)}</dd>
      {cart.discountAmount ? (
        <>
          <dt>
            Remise{" "}
            <span className="text-pebble" translate="no">
              {cart.discount?.code}
            </span>
          </dt>
          <dd className="text-right">−{formatPrice(cart.discountAmount)}</dd>
        </>
      ) : null}
      <dt>Livraison</dt>
      <dd className="text-right">
        {cart.shippingAmount ? formatPrice(cart.shippingAmount) : "Offerte"}
      </dd>
      <dt className="text-label text-pebble mt-3 self-end uppercase">
        Total TTC
      </dt>
      <dd className="text-[40px]/none mt-3 text-right font-light tracking-[-0.03em]">
        {formatPrice(cart.totalAmount)}
      </dd>
    </dl>
  );
}

function Shipping({ cart }: { cart: Cart }) {
  const amount = cart.subtotalAmount - cart.discountAmount;
  const progress = cart.shippingAmount
    ? Math.min(99, Math.floor((amount / FREE_SHIPPING_ABOVE) * 100))
    : 100;
  return (
    <div className="grid gap-2">
      <p className="text-[13px]">
        {cart.shippingAmount ? (
          <>
            Livraison offerte au-delà de {freeShippingAbove} : plus que{" "}
            <b className="font-medium tabular-nums">
              {formatPrice(FREE_SHIPPING_ABOVE - amount + 1)}
            </b>
            .
          </>
        ) : (
          "Livraison offerte, expédiée sous 48 h."
        )}
      </p>
      <div
        aria-label="Progression vers la livraison offerte"
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={progress}
        className="bg-soft/18 h-[3px]"
        role="progressbar"
      >
        <div className="bg-soft h-full" style={{ width: `${progress}%` }} />
      </div>
    </div>
  );
}

function Discount({
  discount,
  locale,
}: {
  discount: Cart["discount"];
  locale: languageCode;
}) {
  const [state, submit, pending] = useActionState<
    { draft?: string; error?: string },
    FormData
  >(async (_, form) => {
    const draft = form.get("code");
    const { error } = await api.account.cart.patch(
      { discountCode: typeof draft === "string" ? draft : null },
      { query: { locale } },
    );
    if (error) {
      return {
        draft: typeof draft === "string" ? draft : undefined,
        error: cartError(codeOf(error.value)),
      };
    }
    window.dispatchEvent(new Event(CART_CHANGE));
    return {};
  }, {});
  const failure =
    state.error && !pending ? (
      <p className={alert} id="code-erreur" role="alert">
        {state.error}
      </p>
    ) : null;
  if (discount) {
    return (
      <form action={submit} className="grid gap-2">
        <div className="border-soft/25 flex items-center justify-between gap-3 border px-3 py-2.5">
          <p className="text-label uppercase" translate="no">
            {discount.code}
          </p>
          <button
            className="text-pebble not-disabled:hover:text-soft text-[13px] underline underline-offset-3 disabled:cursor-wait"
            disabled={pending}
            type="submit"
          >
            Retirer<span className="sr-only"> le code {discount.code}</span>
          </button>
        </div>
        {discount.problem ? (
          <p className={alert}>
            Code gardé, pas encore appliqué.{" "}
            <Unlock missing={discount.missing} />
          </p>
        ) : null}
        {failure}
      </form>
    );
  }
  return (
    <form action={submit} className="grid gap-2">
      <label className="text-label text-pebble uppercase" htmlFor="code">
        Code promo
      </label>
      <div className="flex">
        <input
          aria-describedby={failure ? "code-erreur" : undefined}
          aria-invalid={Boolean(failure)}
          autoCapitalize="characters"
          autoComplete="off"
          className={`${field} text-ink flex-1`}
          defaultValue={state.draft}
          id="code"
          name="code"
          pattern="[A-Z0-9_\-]{3,32}"
          placeholder="EPICES10…"
          required
          spellCheck={false}
          title="3 à 32 lettres majuscules, chiffres, - ou _"
        />
        <button
          className="text-label bg-soft/10 not-disabled:hover:bg-soft/20 inline-flex min-h-11 items-center px-4 uppercase disabled:cursor-wait"
          disabled={pending}
          type="submit"
        >
          Appliquer
        </button>
      </div>
      {failure}
    </form>
  );
}

function Unlock({ missing }: { missing: number | null }) {
  if (missing === null) {
    return "Il ne s’applique pas à ce panier.";
  }
  return missing
    ? `Ajoutez encore ${formatPrice(missing)} d’articles éligibles pour en profiter.`
    : "Ajoutez un article éligible pour en profiter.";
}

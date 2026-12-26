import { createFileRoute, Link } from "@tanstack/react-router";
import type { FormEvent } from "react";
import { useState } from "react";

import { formatMoment } from "../../lib/format";
import type { Declared } from "../../lib/rechop";
import { reach, rechop, STORE_ID } from "../../lib/rechop";
import { useShop } from "../../lib/shop";
import { refusalOf, textsOf } from "../../lib/texts";

const MAX_ORDER_NUMBER = 2_147_483_647;
const ORDER_NUMBER = /^\s*#?\s*(?<number>[1-9]\d{0,9})\s*$/u;

export const Route = createFileRoute("/{-$locale}/withdrawal")({
  validateSearch: (search: Record<string, unknown>): { order?: number } => {
    const order = Number(search.order);
    return Number.isSafeInteger(order) && order > 0 && order <= MAX_ORDER_NUMBER
      ? { order }
      : {};
  },
  head: ({ match }) => ({
    meta: [
      {
        title: `${textsOf(match.context.locale).withdrawTitle} · ${match.context.store.name}`,
      },
    ],
  }),
  component: Withdrawal,
});

function Withdrawal() {
  const { order } = Route.useSearch();
  const { locale, prefix, texts } = useShop();
  const [sent, setSent] = useState<Declared & { number: number }>();
  const [refusal, setRefusal] = useState<string>();
  const [sending, setSending] = useState(false);
  const [badNumber, setBadNumber] = useState(false);

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const digits = ORDER_NUMBER.exec(String(form.get("orderNumber") ?? ""))
      ?.groups?.number;
    const typed =
      digits && Number(digits) <= MAX_ORDER_NUMBER ? digits : undefined;
    setBadNumber(!typed);
    if (!typed) {
      return;
    }
    setSending(true);
    setRefusal(undefined);
    const { data, error } = await reach(() =>
      rechop.POST("/stores/{storeId}/withdrawals", {
        params: { path: { storeId: STORE_ID }, query: { locale } },
        body: {
          name: String(form.get("name") ?? "").trim(),
          email: String(form.get("email") ?? "").trim(),
          orderNumber: Number(typed),
        },
      }),
    );
    setSending(false);
    if (error) {
      setRefusal(refusalOf(texts, error));
      return;
    }
    setSent({ ...data, number: Number(typed) });
  };

  if (sent) {
    const receipts = {
      HELD: texts.receiptHeld,
      SENDING: texts.receiptSending,
      SENT_BEFORE: texts.receiptSentBefore,
    };
    return (
      <section
        className="border-line bg-card mx-auto grid max-w-2xl gap-4 rounded-(--radius-box) border p-8"
        role="status"
      >
        <p className="text-mute text-sm">{texts.orderNumber(sent.number)}</p>
        <h1 className="text-4xl">{texts.withdrawDone}</h1>
        <p>{texts.withdrawReceived(formatMoment(sent.receivedAt, locale))}</p>
        <p>{receipts[sent.receipt]}</p>
        <button
          className="button-ghost w-fit"
          onClick={() => setSent(undefined)}
          type="button"
        >
          {texts.withdrawAnother}
        </button>
      </section>
    );
  }

  return (
    <section className="mx-auto grid max-w-2xl gap-6">
      <h1 className="text-4xl sm:text-5xl">{texts.withdrawTitle}</h1>
      <p>{texts.withdrawIntro}</p>
      <form className="grid gap-4" onSubmit={send}>
        <label className="grid gap-1.5">
          <span className="text-sm font-semibold">{texts.name}</span>
          <input
            autoComplete="name"
            className="field"
            maxLength={100}
            name="name"
            required
          />
        </label>
        <label className="grid gap-1.5">
          <span className="text-sm font-semibold">{texts.orderField}</span>
          <input
            aria-describedby="order-hint"
            aria-invalid={badNumber}
            className="field tabular-nums"
            defaultValue={order}
            inputMode="numeric"
            name="orderNumber"
            required
          />
          <span
            className={badNumber ? "text-danger text-sm" : "text-mute text-sm"}
            id="order-hint"
          >
            {badNumber ? texts.orderInvalid : texts.orderHint}
          </span>
        </label>
        <label className="grid gap-1.5">
          <span className="text-sm font-semibold">{texts.email}</span>
          <input
            autoComplete="email"
            className="field"
            maxLength={254}
            name="email"
            required
            type="email"
          />
          <span className="text-mute text-sm">{texts.withdrawEmailHint}</span>
        </label>
        <p className="text-mute text-sm">{texts.withdrawScope}</p>
        {refusal ? (
          <p className="text-danger" role="alert">
            {refusal}
          </p>
        ) : null}
        <button className="button w-fit" disabled={sending} type="submit">
          {texts.withdrawSend}
        </button>
      </form>
      <p className="text-mute text-sm">
        {texts.withdrawContact}
        <Link
          className="link"
          params={{ locale: prefix }}
          to="/{-$locale}/legal"
        >
          {texts.sellerDetails}
        </Link>
        .
      </p>
    </section>
  );
}

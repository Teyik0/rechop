import type { shopperOrder } from "@rechop/server/modules/orders/model";
import type { declared } from "@rechop/server/modules/withdrawals/model";
import { declareBody } from "@rechop/server/modules/withdrawals/model";
import { focusFirstError, submitOnce } from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { useLocale } from "@teyik0/furin";
import { t } from "elysia";
import { useId, useMemo, useState } from "react";

import { FormField, SubmitButton, useAppForm } from "../../../components/form";
import { api } from "../../../lib/api";
import { formatDate, formatMoment } from "../../../lib/format";
import { field as input, ghost } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import type { Locale } from "../../../paraglide/runtime";
import { getLocale } from "../../../paraglide/runtime";

const OTHER = "other";

const { email, items, name } = declareBody.properties;

const formSchema = (locale: Locale) =>
  standardSchema(
    t.Object({
      name: { ...name, error: m.withdrawal_name_error({}, { locale }) },
      orderNumber: t.String({
        pattern: "^\\s*#?\\s*[1-9]\\d{0,8}\\s*$",
        error: m.withdrawal_order_error({}, { locale }),
      }),
      email: { ...email, error: m.withdrawal_email_error({}, { locale }) },
      items: { ...items, error: m.withdrawal_items_error({}, { locale }) },
    }),
  );

interface Sent extends declared {
  email: string;
  items: string;
  name: string;
  orderNumber: number;
}

interface Prefilled {
  customer: { email: string; name: string };
  order?: string;
  orders: Pick<shopperOrder, "createdAt" | "number" | "withdrawnAt">[];
  storeId: string;
}

const FAILURE: Partial<Record<string, () => string>> = {
  WITHDRAWAL_LIMIT_REACHED: m.withdrawal_limited,
  WITHDRAWAL_ORDER_NOT_FOUND: m.withdrawal_unknown,
};

const title =
  "text-[clamp(36px,5vw,56px)] leading-none font-light tracking-[-0.03em]";

export function Withdrawal(prefilled: Prefilled) {
  const [sent, setSent] = useState<Sent>();
  return sent ? (
    <Done onAgain={() => setSent(undefined)} sent={sent} />
  ) : (
    <>
      <h1 className={title}>{m.withdrawal_title()}</h1>
      <p className="mt-8 max-w-[560px]">{m.withdrawal_intro()}</p>
      <WithdrawalForm {...prefilled} onSent={setSent} />
    </>
  );
}

function WithdrawalForm({
  customer,
  onSent,
  order,
  orders,
  storeId,
}: Prefilled & { onSent: (sent: Sent) => void }) {
  const [typing, setTyping] = useState(
    orders.length === 0 ||
      (order !== undefined &&
        orders.every(({ number }) => String(number) !== order)),
  );
  const [failure, setFailure] = useState<string>();
  const locale = useLocale();
  const uiLocale = getLocale();
  const schema = useMemo(() => formSchema(uiLocale), [uiLocale]);
  const orderId = useId();
  const itemsId = useId();
  const form = useAppForm({
    defaultValues: {
      name: customer.name,
      orderNumber: order ?? "",
      email: customer.email,
      items: "",
    },
    validators: { onSubmit: schema },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => {
      const typed = {
        ...value,
        orderNumber: Number(value.orderNumber.replace("#", "")),
      };
      setFailure(undefined);
      const { data, error } = await api
        .stores({ storeId })
        .withdrawals.post(typed, { query: { locale } });
      if (error) {
        setFailure((FAILURE[error.value.code] ?? m.withdrawal_failed)());
        return;
      }
      onSent({ ...typed, ...data });
    },
  });
  return (
    <form
      {...submitOnce(form)}
      className="mt-10 grid max-w-[560px] gap-5"
      noValidate
    >
      <form.AppField name="name">
        {(field) => (
          <field.TextField
            aria-required
            autoComplete="name"
            label={m.withdrawal_name()}
          />
        )}
      </form.AppField>
      <form.AppField name="orderNumber">
        {(field) => {
          const { isTouched, isValid } = field.state.meta;
          const invalid = !typing && isTouched && !isValid;
          return (
            <>
              {orders.length ? (
                <FormField
                  errors={[{ message: m.withdrawal_pick_error() }]}
                  htmlFor={orderId}
                  invalid={invalid}
                  label={m.withdrawal_pick()}
                >
                  <select
                    aria-describedby={invalid ? `${orderId}-notes` : undefined}
                    aria-invalid={invalid}
                    aria-required
                    className={`${input} aria-invalid:border-ember focus-visible:border-ink w-full outline-none`}
                    id={orderId}
                    name={typing ? undefined : field.name}
                    onBlur={field.handleBlur}
                    onChange={({ target: { value } }) => {
                      setTyping(value === OTHER);
                      field.handleChange(value === OTHER ? "" : value);
                    }}
                    value={typing ? OTHER : field.state.value}
                  >
                    <option disabled value="">
                      {m.withdrawal_pick_empty()}
                    </option>
                    {orders.map(({ createdAt, number, withdrawnAt }) => (
                      <option key={number} value={String(number)}>
                        {(withdrawnAt
                          ? m.withdrawal_pick_sent
                          : m.withdrawal_pick_option)({
                          date: formatDate(createdAt),
                          number,
                        })}
                      </option>
                    ))}
                    <option value={OTHER}>{m.withdrawal_pick_other()}</option>
                  </select>
                </FormField>
              ) : null}
              {typing ? (
                <field.TextField
                  aria-required
                  hint={m.withdrawal_order_hint()}
                  inputMode="numeric"
                  label={m.withdrawal_order()}
                />
              ) : null}
            </>
          );
        }}
      </form.AppField>
      <form.AppField name="email">
        {(field) => (
          <field.TextField
            aria-required
            autoComplete="email"
            hint={m.withdrawal_email_hint()}
            label={m.withdrawal_email()}
            type="email"
          />
        )}
      </form.AppField>
      <form.AppField name="items">
        {(field) => {
          const { errors, isTouched, isValid } = field.state.meta;
          const invalid = isTouched && !isValid;
          return (
            <FormField
              errors={errors}
              hint={m.withdrawal_items_hint()}
              htmlFor={itemsId}
              invalid={invalid}
              label={m.withdrawal_items()}
            >
              <textarea
                aria-describedby={`${itemsId}-notes`}
                aria-invalid={invalid}
                className={`${input} aria-invalid:border-ember focus-visible:border-ink h-auto w-full py-2.5 outline-none`}
                id={itemsId}
                name={field.name}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
                placeholder={m.withdrawal_items_placeholder()}
                rows={3}
                value={field.state.value}
              />
            </FormField>
          );
        }}
      </form.AppField>
      {failure ? (
        <p className="text-ember text-[13px]" role="alert">
          {failure}
        </p>
      ) : null}
      <SubmitButton>{m.withdrawal_confirm()}</SubmitButton>
    </form>
  );
}

const RECEIPT = {
  HELD: m.withdrawal_done_held,
  SENDING: m.withdrawal_done_receipt,
  SENT_BEFORE: m.withdrawal_done_before,
};

const focus = (heading: HTMLHeadingElement | null) => heading?.focus();

function Done({ onAgain, sent }: { onAgain: () => void; sent: Sent }) {
  const rows = [
    [m.withdrawal_name(), sent.name],
    [m.withdrawal_order(), String(sent.orderNumber)],
    [m.withdrawal_email(), sent.email],
    [m.withdrawal_done_items(), sent.items.trim() || m.withdrawal_done_whole()],
  ];
  return (
    <>
      <h1 className={`${title} outline-none`} ref={focus} tabIndex={-1}>
        {m.withdrawal_done_title()}
      </h1>
      <p className="mt-8">
        {m.withdrawal_done_received({ date: formatMoment(sent.receivedAt) })}
      </p>
      <dl className="mt-8 grid">
        {rows.map(([label, value]) => (
          <div
            className="border-line grid gap-1 border-t py-3 sm:grid-cols-[200px_1fr]"
            key={label}
          >
            <dt className="text-label uppercase">{label}</dt>
            <dd className="wrap-anywhere whitespace-pre-line">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="border-line border-t pt-6">
        {RECEIPT[sent.receipt]({ email: sent.email })}
      </p>
      {sent.receipt === "SENDING" ? (
        <p className="text-mute mt-3 text-[13px]">
          {m.withdrawal_done_missing()}
        </p>
      ) : null}
      <button className={`${ghost} mt-8`} onClick={onAgain} type="button">
        {m.withdrawal_again()}
      </button>
    </>
  );
}

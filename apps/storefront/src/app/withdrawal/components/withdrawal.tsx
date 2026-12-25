import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { shopperOrder } from "@rechop/server/modules/orders/model";
import type { declared } from "@rechop/server/modules/withdrawals/model";
import { declareBody } from "@rechop/server/modules/withdrawals/model";
import { focusFirstError, submitOnce } from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { useLocale } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import { useId, useMemo, useRef, useState } from "react";

import { FormField, SubmitButton, useAppForm } from "../../../components/form";
import { api } from "../../../lib/api";
import { formatDate, formatMoment } from "../../../lib/format";
import { field as input, ghost, textLink } from "../../../lib/styles";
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
      items: t.Array(items.items),
    }),
  );

type Picked = NonNullable<declareBody["items"]>;

type Line = Pick<
  shopperOrder["items"][number],
  "id" | "productName" | "quantity" | "variantName"
>;

interface Sent extends declared {
  email: string;
  items: string[];
  name: string;
  orderNumber: number;
}

interface Prefilled {
  customer: { email: string; name: string };
  order?: string;
  orders: (Pick<shopperOrder, "createdAt" | "number" | "withdrawnAt"> & {
    items: Line[];
  })[];
  storeId: string;
}

const linesOf = (orders: Prefilled["orders"], orderNumber: string) =>
  orders.find(({ number }) => String(number) === orderNumber)?.items ?? [];

const nameOf = ({ productName, variantName }: Line) =>
  variantName ? `${productName} · ${variantName}` : productName;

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
  const form = useAppForm({
    defaultValues: {
      name: customer.name,
      orderNumber: order ?? "",
      email: customer.email,
      items: [] as Picked,
    },
    validators: { onSubmit: schema },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => {
      const { items: picked, ...rest } = value;
      const typed = {
        ...rest,
        orderNumber: Number(value.orderNumber.replace("#", "")),
      };
      setFailure(undefined);
      const { data, error } = await api
        .stores({ storeId })
        .withdrawals.post(
          { ...typed, items: picked.length ? picked : undefined },
          { query: { locale } },
        );
      if (error) {
        setFailure((FAILURE[error.value.code] ?? m.withdrawal_failed)());
        return;
      }
      const lines = linesOf(orders, value.orderNumber);
      onSent({
        ...typed,
        ...data,
        items: picked.flatMap(({ orderItemId, quantity }) =>
          lines.flatMap((line) =>
            line.id === orderItemId ? [`${quantity} × ${nameOf(line)}`] : [],
          ),
        ),
      });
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
                      form.setFieldValue("items", []);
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
      <form.Subscribe selector={({ values }) => values.orderNumber}>
        {(number) => {
          const lines = typing ? [] : linesOf(orders, number);
          return lines.length ? (
            <form.AppField name="items">
              {(field) => (
                <ItemsPicker
                  lines={lines}
                  onChange={field.handleChange}
                  picked={field.state.value}
                />
              )}
            </form.AppField>
          ) : null;
        }}
      </form.Subscribe>
      {typing ? (
        <div className="grid gap-1.5">
          <p className="text-label uppercase">{m.withdrawal_items()}</p>
          <p>{m.withdrawal_done_whole()}</p>
          <p className="text-mute text-[13px]">
            {customer.email ? (
              m.withdrawal_items_write()
            ) : (
              <ParaglideMessage
                inputs={{}}
                markup={{
                  a: ({ children }) => (
                    <Link
                      className="text-ink underline underline-offset-3"
                      to="/sign-in?returnTo=/withdrawal"
                    >
                      {children}
                    </Link>
                  ),
                }}
                message={m.withdrawal_items_sign_in}
              />
            )}
          </p>
        </div>
      ) : null}
      {failure ? (
        <p className="text-ember text-[13px]" role="alert">
          {failure}
        </p>
      ) : null}
      <SubmitButton>{m.withdrawal_confirm()}</SubmitButton>
    </form>
  );
}

function ItemsPicker({
  lines,
  onChange,
  picked,
}: {
  lines: Line[];
  onChange: (picked: Picked) => void;
  picked: Picked;
}) {
  const id = useId();
  const select = useRef<HTMLSelectElement>(null);
  const isPicked = (line: Line) =>
    picked.some(({ orderItemId }) => orderItemId === line.id);
  const left = lines.filter((line) => !isPicked(line));
  const more = left.length
    ? m.withdrawal_items_add()
    : m.withdrawal_items_all();
  return (
    <div className="grid gap-3">
      <FormField
        errors={[]}
        hint={m.withdrawal_items_hint()}
        htmlFor={id}
        invalid={false}
        label={m.withdrawal_items()}
      >
        <select
          aria-describedby={`${id}-notes`}
          className={`${input} focus-visible:border-ink w-full outline-none`}
          id={id}
          onChange={({ target: { value } }) =>
            onChange([
              ...picked,
              ...left.flatMap((line) =>
                line.id === value
                  ? [{ orderItemId: line.id, quantity: line.quantity }]
                  : [],
              ),
            ])
          }
          ref={select}
          value=""
        >
          <option value="">
            {picked.length ? more : m.withdrawal_done_whole()}
          </option>
          {left.map((line) => (
            <option key={line.id} value={line.id}>
              {nameOf(line)}
            </option>
          ))}
        </select>
      </FormField>
      {picked.length ? (
        <ul className="grid">
          {lines.filter(isPicked).map((line) => (
            <li
              className="border-line flex items-center gap-4 border-t py-3 last:border-b"
              key={line.id}
            >
              <span className="min-w-0 flex-1 wrap-anywhere">
                {nameOf(line)}
              </span>
              <select
                aria-label={m.withdrawal_items_quantity({ item: nameOf(line) })}
                className={`${input} focus-visible:border-ink outline-none`}
                onChange={({ target: { value } }) =>
                  onChange(
                    picked.map((one) =>
                      one.orderItemId === line.id
                        ? { ...one, quantity: Number(value) }
                        : one,
                    ),
                  )
                }
                value={
                  picked.find(({ orderItemId }) => orderItemId === line.id)
                    ?.quantity
                }
              >
                {Array.from(
                  { length: line.quantity },
                  (_, index) => index + 1,
                ).map((quantity) => (
                  <option key={quantity} value={quantity}>
                    {quantity}
                  </option>
                ))}
              </select>
              <button
                aria-label={m.withdrawal_items_remove_one({
                  item: nameOf(line),
                })}
                className={textLink}
                onClick={() => {
                  onChange(
                    picked.filter(({ orderItemId }) => orderItemId !== line.id),
                  );
                  select.current?.focus();
                }}
                type="button"
              >
                {m.withdrawal_items_remove()}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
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
    [
      m.withdrawal_done_items(),
      sent.items.join("\n") || m.withdrawal_done_whole(),
    ],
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

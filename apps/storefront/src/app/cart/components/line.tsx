import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { cart } from "@rechop/server/modules/carts/model";
import { Link } from "@teyik0/furin/link";
import { BotIcon, GiftIcon } from "lucide-react";

import { Quantity } from "../../../components/quantity";
import { formatPrice } from "../../../lib/format";
import { ghost, shot, textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";

const GONE: Partial<
  Record<NonNullable<cart["lines"][number]["issue"]>, () => string>
> = {
  BUNDLE_ONLY: m.cart_line_bundle_only,
  CHOICE_INCOMPLETE: m.cart_line_rebuild,
  CHOICE_UNAVAILABLE: m.cart_line_rebuild,
};

const dot =
  "flex items-start gap-2 text-[13px] before:mt-[7px] before:size-[7px] before:shrink-0 before:rounded-full";

export function Line({
  by,
  currency,
  gift,
  line,
  onQuantity,
  pending,
}: {
  by: string | null;
  currency: cart["currency"];
  gift: string | null;
  line: cart["lines"][number];
  onQuantity: (quantity: number) => void;
  pending: boolean;
}) {
  const gone = Boolean(line.issue && line.issue !== "INSUFFICIENT_STOCK");
  return (
    <li className="border-line grid grid-cols-[72px_minmax(0,1fr)] gap-x-4 gap-y-3 border-b py-6 sm:grid-cols-[104px_minmax(0,1fr)_auto] sm:gap-x-6">
      <div className={`${shot} aspect-square sm:row-span-2`}>
        {line.productImage ? (
          <img
            alt=""
            className={`size-full object-cover mix-blend-multiply ${gone ? "opacity-45 grayscale" : ""}`}
            height={128}
            loading="lazy"
            src={line.productImage}
            width={128}
          />
        ) : null}
      </div>
      <div className="grid min-w-0 content-start gap-1.5">
        <h2 className="text-[19px]/[1.2] tracking-[-0.01em]">
          {line.productSlug ? (
            <Link
              className={`underline-offset-4 hover:underline ${gone ? "text-mute" : ""}`}
              params={{ slug: line.productSlug }}
              to="/products/:slug"
            >
              {line.productName}
            </Link>
          ) : (
            <span className={gone ? "text-mute" : ""}>{line.productName}</span>
          )}
        </h2>
        <p className="text-label uppercase opacity-80">
          {line.variantName ? `${line.variantName} · ` : null}
          {m.cart_line_unit_price({
            price: formatPrice(line.unitPrice, currency),
          })}
        </p>
        <Contents contents={line.contents} />
        {by ? (
          <p className="text-label border-ink/40 inline-flex items-center gap-1.5 justify-self-start border border-dashed px-2 py-[3px] uppercase">
            <BotIcon aria-hidden="true" className="size-3.5 shrink-0" />
            {m.cart_line_added_by({ name: by })}
          </p>
        ) : null}
        {gift === null ? null : (
          <p className="text-label border-ink/40 inline-flex items-center gap-1.5 justify-self-start border px-2 py-[3px] uppercase">
            <GiftIcon aria-hidden="true" className="size-3.5 shrink-0" />
            {m.cart_line_gift_note({ promotion: gift })}
          </p>
        )}
        <Issue line={line} onQuantity={onQuantity} pending={pending} />
      </div>
      <Price
        className="max-sm:hidden sm:text-right"
        currency={currency}
        gift={gift}
        line={line}
      />
      {gift === null ? (
        <div className="col-span-2 flex items-center justify-between gap-4 sm:col-start-2">
          {gone ? (
            <span className="text-label text-mute uppercase">
              {(GONE[line.issue ?? "UNAVAILABLE"] ?? m.cart_line_sold_out)()}
            </span>
          ) : (
            <Quantity
              disabled={pending}
              label={line.productName}
              onChange={onQuantity}
              value={line.quantity}
            />
          )}
          <button
            className={`${gone ? ghost : textLink} max-sm:mr-auto`}
            disabled={pending}
            onClick={() => onQuantity(0)}
            type="button"
          >
            <ParaglideMessage
              inputs={{ product: line.productName }}
              markup={{
                sr: ({ children }) => (
                  <span className="sr-only">{children}</span>
                ),
              }}
              message={m.cart_line_remove}
            />
          </button>
          <Price
            className="sm:hidden"
            currency={currency}
            gift={gift}
            line={line}
          />
        </div>
      ) : (
        <div className="col-span-2 flex items-center justify-between gap-4 sm:col-start-2">
          <span className="text-label uppercase opacity-80">
            × {line.quantity}
          </span>
          <Price
            className="sm:hidden"
            currency={currency}
            gift={gift}
            line={line}
          />
        </div>
      )}
    </li>
  );
}

function Price({
  className,
  currency,
  gift,
  line,
}: {
  className: string;
  currency: cart["currency"];
  gift: string | null;
  line: cart["lines"][number];
}) {
  const gone = Boolean(line.issue && line.issue !== "INSUFFICIENT_STOCK");
  const total = "text-[19px]/[1.2] tracking-[-0.01em] tabular-nums";
  if (gift !== null) {
    return (
      <p className={`${total} ${className}`}>
        <s className="text-mute mr-2 text-[15px]">
          {formatPrice(line.totalPrice, currency)}
        </s>
        {m.cart_line_gift()}
      </p>
    );
  }
  return (
    <p
      className={`${total} ${gone ? "text-mute line-through" : ""} ${className}`}
    >
      {formatPrice(line.totalPrice, currency)}
    </p>
  );
}

function Issue({
  line,
  onQuantity,
  pending,
}: {
  line: cart["lines"][number];
  onQuantity: (quantity: number) => void;
  pending: boolean;
}) {
  if (line.issue === "BUNDLE_ONLY") {
    return (
      <p className={`${dot} before:bg-ember`}>
        <span>
          <ParaglideMessage
            markup={{
              b: ({ children }) => <b className="font-medium">{children}</b>,
              link: ({ children }) =>
                line.productSlug ? (
                  <Link
                    className={textLink}
                    params={{ slug: line.productSlug }}
                    to="/products/:slug"
                  >
                    {children}
                  </Link>
                ) : (
                  children
                ),
            }}
            message={m.cart_issue_bundle_only}
          />
        </span>
      </p>
    );
  }
  if (
    line.issue === "CHOICE_INCOMPLETE" ||
    line.issue === "CHOICE_UNAVAILABLE"
  ) {
    return (
      <p className={`${dot} before:bg-ember`}>
        <span>
          <ParaglideMessage
            markup={{
              b: ({ children }) => <b className="font-medium">{children}</b>,
            }}
            message={
              line.issue === "CHOICE_INCOMPLETE"
                ? m.cart_issue_choice_incomplete
                : m.cart_issue_choice_unavailable
            }
          />
        </span>
      </p>
    );
  }
  if (line.issue === "UNAVAILABLE") {
    return (
      <p className={`${dot} before:bg-ember`}>
        <span>
          <ParaglideMessage
            markup={{
              b: ({ children }) => <b className="font-medium">{children}</b>,
            }}
            message={m.cart_issue_unavailable}
          />
        </span>
      </p>
    );
  }
  if (line.available === 0) {
    return (
      <p className={`${dot} before:bg-ember`}>
        <span>
          <ParaglideMessage
            markup={{
              b: ({ children }) => <b className="font-medium">{children}</b>,
            }}
            message={m.cart_issue_out_of_stock}
          />
        </span>
      </p>
    );
  }
  if (!line.available) {
    return null;
  }
  const { available } = line;
  return (
    <p className={`${dot} before:bg-ochre`}>
      <span>
        <b className="font-medium">{m.cart_issue_few_left({ available })}</b>{" "}
        <button
          className={textLink}
          disabled={pending}
          onClick={() => onQuantity(available)}
          type="button"
        >
          {m.cart_issue_adjust({ available })}
        </button>
      </span>
    </p>
  );
}

function Contents({
  contents,
}: {
  contents: cart["lines"][number]["contents"];
}) {
  if (!contents.length) {
    return null;
  }
  return (
    <details className="text-mute text-[13px]">
      <summary className="hover:text-ink cursor-pointer underline-offset-3 hover:underline">
        {m.cart_line_contents({
          count: contents.reduce((sum, { quantity }) => sum + quantity, 0),
        })}
      </summary>
      <ul className="mt-2 grid gap-0.5 pl-3.5">
        {contents.map((item) => (
          <li key={`${item.optionId}:${item.variantId ?? ""}`}>
            {item.quantity} × {item.name}
            {item.variantName ? `, ${item.variantName}` : null}
            {item.chosen ? ` · ${m.cart_line_chosen()}` : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

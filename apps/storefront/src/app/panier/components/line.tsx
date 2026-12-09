import type { cart } from "@spice-world/server/modules/carts/model";
import { BotIcon } from "lucide-react";

import { Quantity } from "../../../components/quantity";
import { formatPrice } from "../../../lib/format";
import { ghost, shot, textLink } from "../../../lib/styles";

const GONE: Partial<
  Record<NonNullable<cart["lines"][number]["issue"]>, string>
> = {
  BUNDLE_ONLY: "En coffret uniquement",
  CHOICE_INCOMPLETE: "À recomposer",
  CHOICE_UNAVAILABLE: "À recomposer",
};

const dot =
  "flex items-start gap-2 text-[13px] before:mt-[7px] before:size-[7px] before:shrink-0 before:rounded-full";

export function Line({
  by,
  line,
  onQuantity,
  pending,
}: {
  by: string | null;
  line: cart["lines"][number];
  onQuantity: (quantity: number) => void;
  pending: boolean;
}) {
  const gone = Boolean(line.issue && line.issue !== "INSUFFICIENT_STOCK");
  const total = `text-[19px]/[1.2] tracking-[-0.01em] tabular-nums ${gone ? "text-mute line-through" : ""}`;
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
        <h2
          className={`text-[19px]/[1.2] tracking-[-0.01em] ${gone ? "text-mute" : ""}`}
        >
          {line.productSlug ? (
            <a
              className="underline-offset-4 hover:underline"
              href={`/produits/${line.productSlug}/`}
            >
              {line.productName}
            </a>
          ) : (
            line.productName
          )}
        </h2>
        <p className="text-label uppercase opacity-80">
          {line.variantName ? `${line.variantName} · ` : null}
          {formatPrice(line.unitPrice)} l’unité
        </p>
        {line.selections.length ? (
          <ul className="text-[13px] opacity-80">
            {line.selections.map((choice) => (
              <li key={`${choice.optionId}:${choice.variantId ?? ""}`}>
                {choice.quantity} × {choice.name}
                {choice.variantName ? ` · ${choice.variantName}` : null}
              </li>
            ))}
          </ul>
        ) : null}
        {by ? (
          <p className="text-label border-ink/40 inline-flex items-center gap-1.5 justify-self-start border border-dashed px-2 py-[3px] uppercase">
            <BotIcon aria-hidden="true" className="size-3.5 shrink-0" />
            Ajouté par {by}
          </p>
        ) : null}
        <Issue line={line} onQuantity={onQuantity} pending={pending} />
      </div>
      <p className={`${total} max-sm:hidden sm:text-right`}>
        {formatPrice(line.totalPrice)}
      </p>
      <div className="col-span-2 flex items-center justify-between gap-4 sm:col-start-2">
        {gone ? (
          <span className="text-label text-mute uppercase">
            {GONE[line.issue ?? "UNAVAILABLE"] ?? "Épuisé"}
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
          Retirer<span className="sr-only"> {line.productName}</span>
        </button>
        <p className={`${total} sm:hidden`}>{formatPrice(line.totalPrice)}</p>
      </div>
    </li>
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
          <b className="font-medium">Vendu uniquement en coffret.</b> Retirez-le
          pour continuer
          {line.productSlug ? (
            <>
              , ou{" "}
              <a className={textLink} href={`/produits/${line.productSlug}/`}>
                choisissez un coffret qui le contient
              </a>
            </>
          ) : null}
          .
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
          <b className="font-medium">
            {line.issue === "CHOICE_INCOMPLETE"
              ? "Ce coffret a changé."
              : "Un article choisi n’est plus disponible."}
          </b>{" "}
          Retirez-le pour continuer.
        </span>
      </p>
    );
  }
  if (line.issue === "UNAVAILABLE") {
    return (
      <p className={`${dot} before:bg-ember`}>
        <span>
          <b className="font-medium">N’est plus disponible.</b> Retirez-le pour
          continuer.
        </span>
      </p>
    );
  }
  if (line.available === 0) {
    return (
      <p className={`${dot} before:bg-ember`}>
        <span>
          <b className="font-medium">Stock insuffisant.</b> Retirez-le ou
          réduisez vos autres articles.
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
        <b className="font-medium">Il n’en reste que {available}.</b>{" "}
        <button
          className={textLink}
          disabled={pending}
          onClick={() => onQuantity(available)}
          type="button"
        >
          Ajuster à {available}
        </button>
      </span>
    </p>
  );
}

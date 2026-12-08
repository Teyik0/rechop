import type { cart } from "@spice-world/server/modules/carts/model";
import { BotIcon } from "lucide-react";

import { Quantity } from "../../../components/quantity";
import { formatPrice } from "../../../lib/format";
import { ghost, shot, textLink } from "../../../lib/styles";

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
  const gone = line.issue === "UNAVAILABLE";
  const href = `/produits/${line.productSlug}`;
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
        <h2 className="text-[19px]/[1.2] tracking-[-0.01em]">
          <a
            className={`underline-offset-4 hover:underline ${gone ? "text-mute" : ""}`}
            href={href}
          >
            {line.productName}
          </a>
        </h2>
        <p className="text-label uppercase opacity-80">
          {line.variantName ? `${line.variantName} · ` : null}
          {formatPrice(line.unitPrice)} l’unité
        </p>
        {line.contents.length ? <Contents line={line} /> : null}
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
          <span className="text-label text-mute uppercase">Épuisé</span>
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

function Contents({ line }: { line: cart["lines"][number] }) {
  return (
    <details className="text-mute text-[13px]">
      <summary className="hover:text-ink cursor-pointer">
        Contient {line.contents.length} produit
        {line.contents.length > 1 ? "s" : ""}
      </summary>
      <ul className="mt-1.5 grid gap-1">
        {line.contents.map((content) => (
          <li key={content.variantId}>
            {content.quantity} × {content.productName}
            {content.variantName ? ` — ${content.variantName}` : null}
          </li>
        ))}
      </ul>
    </details>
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

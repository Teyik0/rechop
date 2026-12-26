import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { languageCode } from "@rechop/server/modules/locales/model";
import type {
  publicListItem,
  publicProductResult,
} from "@rechop/server/modules/products/model";
import { INLINE_PICKS } from "@rechop/server/modules/products/model";
import type { hostResult } from "@rechop/server/modules/stores/model";
import { Link } from "@teyik0/furin/link";
import { PackageIcon } from "lucide-react";
import { useState } from "react";

import { AddToCart } from "../../../../components/add-to-cart";
import { ProductCard } from "../../../../components/product-card";
import { Quantity } from "../../../../components/quantity";
import { api } from "../../../../lib/api";
import { formatPrice } from "../../../../lib/format";
import type { ShippingOffer } from "../../../../lib/shipping";
import { chip, ghost, shot, solid } from "../../../../lib/styles";
import { m } from "../../../../paraglide/messages";
import { Gallery } from "./gallery";
import { columns, crumb, Reassurance, StockLine } from "./shared";

type Pack = Extract<publicProductResult, { kind: "BUNDLE" }>;
type Variant = Pack["variants"][number];
type Slot = Variant["slots"][number];
type Option = Slot["options"][number];
type Collection = Extract<Option, { collectionId: string }>;
type Pickable = Collection["variants"][number];

interface Pick {
  box: boolean;
  delta: number;
  image?: string;
  key: string;
  label: string | null;
  name: string;
  optionId: string;
  out: boolean;
  productId?: string;
  slug?: string;
  variantId?: string;
}

type Picked = Pick & { quantity: number };

const isChoice = ({ options }: Slot) =>
  options.length > 1 || options.some((option) => "collectionId" in option);

const linkOf = ({ productSlug, productStatus }: Pickable) =>
  productStatus === "PUBLISHED" ? productSlug : undefined;

const pickOf = (option: Collection, pickable: Pickable): Pick => ({
  box: false,
  delta: option.surcharge,
  image: pickable.productImage ?? undefined,
  key: `${option.id}:${pickable.variantId}`,
  label: pickable.label,
  name: pickable.productName,
  optionId: option.id,
  out: pickable.stockState === "out",
  productId: pickable.productId,
  slug: linkOf(pickable),
  variantId: pickable.variantId,
});

const picksOf = (option: Option): Pick[] => {
  if ("collectionId" in option) {
    return option.variants.map((pickable) => pickOf(option, pickable));
  }
  const base = {
    delta: option.surcharge,
    key: option.id,
    optionId: option.id,
    out: option.stockState === "out",
  };
  return "productId" in option
    ? [
        {
          ...base,
          box: false,
          image: option.productImage ?? undefined,
          label: option.label,
          name: option.productName,
          productId: option.productId,
          slug: linkOf(option),
        },
      ]
    : [{ ...base, box: true, label: null, name: option.name }];
};

const legendOf = (slot: Slot, position: number) => {
  const [only] = slot.options;
  return m.catalog_slot_legend({
    name:
      slot.options.length === 1 && only && "collectionId" in only
        ? only.collectionName
        : m.catalog_slot_choice(),
    position,
  });
};

export function PackView({
  currency,
  locale,
  pack,
  parts,
  shipping,
  storeId,
  vatIncluded,
}: {
  currency: hostResult["currency"];
  locale: languageCode;
  pack: Pack;
  parts: publicListItem[];
  shipping: ShippingOffer;
  storeId: string;
  vatIncluded: boolean;
}) {
  const [variant, setVariant] = useState(
    () =>
      pack.variants.find(({ stockState }) => stockState !== "out") ??
      pack.variants[0],
  );
  const partOf = new Map(parts.map((part) => [part.id, part]));
  const alone = [
    ...new Set(
      (variant?.slots ?? []).flatMap(({ options }) =>
        options.flatMap((option) =>
          "productId" in option ? [option.productId] : [],
        ),
      ),
    ),
  ].flatMap((id) => {
    const part = partOf.get(id);
    return part && part.priceMin !== null ? [part] : [];
  });
  return (
    <>
      <section
        className={`${columns} md:px-gutter items-start gap-7 pt-24 md:pt-28`}
        data-header="ink"
      >
        <Gallery images={pack.images} name={pack.name} variant={variant} />
        <div className="px-gutter grid gap-[22px] pt-2 md:px-0">
          <nav
            aria-label={m.catalog_breadcrumb()}
            className="text-label text-mute flex flex-wrap gap-2 uppercase"
          >
            <Link className={crumb} to="/collection">
              {m.catalog_breadcrumb_collection()}
            </Link>
            <span aria-hidden="true">/</span>
            <Link
              className={crumb}
              search={{ kind: "BUNDLE" }}
              to="/collection"
            >
              {m.catalog_packs()}
            </Link>
          </nav>
          <h1 className="text-[clamp(36px,4.2vw,56px)] leading-[1.02] font-light tracking-[-0.035em] text-balance first-letter:uppercase">
            {pack.name}
          </h1>
          {variant ? (
            <PackPrice variant={variant} vatIncluded={vatIncluded} />
          ) : null}
          <p className="text-mute max-w-[52ch]">{pack.description}</p>
          {pack.variants.length > 1 && variant ? (
            <fieldset className="border-line min-w-0 border-t pt-[22px]">
              <legend className="text-label float-left mb-2.5 w-full uppercase opacity-80">
                {m.catalog_pack_format()} —{" "}
                <b className="text-ink text-[13px] font-medium tracking-normal normal-case">
                  {variant.name}
                </b>
              </legend>
              <div className="text-label clear-both flex flex-wrap gap-1.5 uppercase">
                {pack.variants.map((format) => (
                  <label
                    className={`${chip} has-checked:border-ink has-checked:bg-ink has-checked:text-soft has-focus-visible:outline-ink cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-3 ${format.stockState === "out" ? "line-through" : ""}`}
                    key={format.id}
                  >
                    <input
                      checked={format.id === variant.id}
                      className="sr-only"
                      name="format"
                      onChange={() => setVariant(format)}
                      type="radio"
                    />
                    {format.name}
                    {format.stockState === "out" ? (
                      <span className="sr-only">
                        {" "}
                        {m.catalog_option_sold_out()}
                      </span>
                    ) : null}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          {variant && !variant.choice ? (
            <>
              <Contents slots={variant.slots} />
              <AddToCart
                currency={currency}
                locale={locale}
                name={pack.name}
                price={variant.fromPrice}
                storeId={storeId}
                variant={variant}
              />
            </>
          ) : null}
          {variant?.choice ? (
            <a className={solid} href="#composer">
              {m.catalog_compose_cta()}
            </a>
          ) : null}
          {variant ? <StockLine state={variant.stockState} /> : null}
          <Reassurance perishable={pack.perishable} shipping={shipping} />
        </div>
      </section>
      {variant?.choice ? (
        <Composer
          currency={currency}
          key={variant.id}
          locale={locale}
          pack={pack}
          storeId={storeId}
          variant={variant}
          vatIncluded={vatIncluded}
        />
      ) : null}
      {alone.length ? (
        <section aria-labelledby="alone-title" className="px-gutter pt-24">
          <h2 className="text-title mb-6" id="alone-title">
            {m.catalog_also_alone()}
          </h2>
          <ul className="grid grid-cols-2 gap-3.5 md:grid-cols-4">
            {alone.map((part) => (
              <ProductCard currency={currency} key={part.id} product={part} />
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

function PackPrice({
  variant,
  vatIncluded,
}: {
  variant: Variant;
  vatIncluded: boolean;
}) {
  const value = variant.value ?? 0;
  const saving = value - variant.fromPrice;
  return (
    <div className="grid gap-1.5">
      <p className="flex items-baseline gap-3">
        <b className="text-3xl/none font-light tracking-[-0.02em] tabular-nums">
          {variant.choice
            ? m.catalog_price_from({
                price: formatPrice(variant.fromPrice, variant.currency),
              })
            : formatPrice(variant.fromPrice, variant.currency)}
        </b>
        {vatIncluded ? (
          <span className="text-label uppercase opacity-80">
            {m.catalog_tax_included()}
          </span>
        ) : null}
      </p>
      {saving > 0 ? (
        <p className="text-mute text-sm">
          <ParaglideMessage
            inputs={{
              saving: formatPrice(saving, variant.currency),
              value: formatPrice(value, variant.currency),
            }}
            markup={{
              b: ({ children }) => (
                <b className="text-leaf font-medium">{children}</b>
              ),
            }}
            message={m.catalog_bought_apart}
          />
        </p>
      ) : null}
    </div>
  );
}

function Thumb({ box, image }: { box: boolean; image?: string }) {
  if (box) {
    return (
      <span className="border-ink/30 grid size-12 shrink-0 place-items-center border border-dashed">
        <PackageIcon
          aria-hidden="true"
          className="text-mute size-5"
          strokeWidth={1.4}
        />
      </span>
    );
  }
  return (
    <span className={`${shot} size-12 shrink-0 overflow-hidden`}>
      {image ? (
        <img
          alt=""
          className="size-full object-cover mix-blend-multiply"
          height={128}
          loading="lazy"
          src={image}
          width={128}
        />
      ) : null}
    </span>
  );
}

function PickName({ pick }: { pick: Pick }) {
  return (
    <span className="min-w-0">
      {pick.slug ? (
        <Link
          className={crumb}
          params={{ slug: pick.slug }}
          to="/products/:slug"
        >
          {pick.name}
        </Link>
      ) : (
        pick.name
      )}
      {pick.label ? <span className="text-mute"> · {pick.label}</span> : null}
      {pick.box && !pick.delta ? (
        <span className="text-mute"> · {m.catalog_pack_free()}</span>
      ) : null}
    </span>
  );
}

function Contents({ slots }: { slots: Slot[] }) {
  return (
    <div className="border-line grid gap-3 border-y py-[18px]">
      <h2 className="text-label uppercase opacity-80">
        {m.catalog_pack_contents()}
      </h2>
      <ul className="grid gap-2.5">
        {slots.flatMap((slot) =>
          slot.options.flatMap(picksOf).map((pick) => (
            <li
              className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-3.5"
              key={pick.key}
            >
              <Thumb box={pick.box} image={pick.image} />
              <PickName pick={pick} />
              <span className="tabular-nums">× {slot.quantity}</span>
            </li>
          )),
        )}
      </ul>
    </div>
  );
}

function Composer({
  currency,
  locale,
  pack,
  storeId,
  variant,
  vatIncluded,
}: {
  currency: hostResult["currency"];
  locale: languageCode;
  pack: Pack;
  storeId: string;
  variant: Variant;
  vatIncluded: boolean;
}) {
  const [chosen, setChosen] = useState<Record<string, Picked[]>>({});
  const { slots } = variant;
  const pickedOf = (slot: Slot) => chosen[slot.id] ?? [];
  const countOf = (slot: Slot) =>
    pickedOf(slot).reduce((sum, { quantity }) => sum + quantity, 0);
  const position = (slot: Slot) => slots.indexOf(slot) + 1;
  const missing = slots.find(
    (slot) => isChoice(slot) && countOf(slot) < slot.quantity,
  );
  const total = slots
    .flatMap(pickedOf)
    .reduce(
      (sum, { delta, quantity }) => sum + delta * quantity,
      variant.price,
    );
  const selections = slots.flatMap((slot) =>
    isChoice(slot)
      ? pickedOf(slot).map(({ optionId, quantity, variantId }) => ({
          optionId,
          quantity,
          ...(variantId && { variantId }),
        }))
      : [],
  );
  const set = (slot: Slot, pick: Pick, quantity: number) =>
    setChosen((previous) => {
      const others = (previous[slot.id] ?? []).filter(
        ({ key }) => key !== pick.key,
      );
      return {
        ...previous,
        [slot.id]:
          slot.quantity === 1
            ? [{ ...pick, quantity }]
            : [...others, ...(quantity ? [{ ...pick, quantity }] : [])],
      };
    });
  return (
    <section
      aria-labelledby="composer-title"
      className={`${columns} px-gutter scroll-mt-6 items-start gap-10 pt-24`}
      id="composer"
    >
      <div className="grid gap-9">
        <h2 className="text-title" id="composer-title">
          {m.catalog_compose()}
        </h2>
        {slots.map((slot) =>
          isChoice(slot) ? (
            <ChoiceSlot
              chosen={pickedOf(slot)}
              currency={currency}
              key={slot.id}
              legend={legendOf(slot, position(slot))}
              locale={locale}
              onPick={(pick, quantity) => set(slot, pick, quantity)}
              packId={pack.id}
              slot={slot}
              storeId={storeId}
            />
          ) : (
            slot.options.flatMap(picksOf).map((pick) => (
              <div
                className="border-line grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-3.5 border-t pt-[18px]"
                key={pick.key}
              >
                <Thumb box={pick.box} image={pick.image} />
                <span className="grid">
                  <span className="text-label mb-0.5 uppercase">
                    {m.catalog_always_included({ position: position(slot) })}
                  </span>
                  <PickName pick={pick} />
                </span>
                <span className="tabular-nums">× {slot.quantity}</span>
              </div>
            ))
          ),
        )}
      </div>
      <aside
        aria-labelledby="box-title"
        className="border-line bg-soft/60 grid gap-3.5 border p-6 md:sticky md:top-6"
      >
        <h2 className="text-label uppercase" id="box-title">
          {m.catalog_your_box()}
        </h2>
        <ul className="grid gap-2 text-sm">
          {slots.flatMap((slot) => {
            const rows = isChoice(slot)
              ? pickedOf(slot)
              : slot.options
                  .flatMap(picksOf)
                  .map((pick) => ({ ...pick, quantity: slot.quantity }));
            return [
              ...rows.map((pick) => (
                <li className="flex justify-between gap-3" key={pick.key}>
                  <span className="min-w-0">
                    {pick.quantity > 1 ? `${pick.quantity} × ` : null}
                    {pick.name}
                    {pick.label ? (
                      <span className="text-mute"> · {pick.label}</span>
                    ) : null}
                  </span>
                  <span className="text-mute whitespace-nowrap">
                    {pick.delta
                      ? m.catalog_option_extra({
                          price: formatPrice(
                            pick.delta * pick.quantity,
                            currency,
                          ),
                        })
                      : m.catalog_option_included()}
                  </span>
                </li>
              )),
              ...(isChoice(slot) && countOf(slot) < slot.quantity
                ? [
                    <li
                      className="text-mute flex justify-between gap-3"
                      key={slot.id}
                    >
                      <span>
                        {m.catalog_choose({
                          name: legendOf(slot, position(slot)),
                        })}
                      </span>
                      <span aria-hidden="true">—</span>
                    </li>,
                  ]
                : []),
            ];
          })}
        </ul>
        <p className="border-line flex items-baseline justify-between border-t pt-3.5">
          <b className="text-3xl/none font-light tracking-[-0.02em] tabular-nums">
            {formatPrice(total, variant.currency)}
          </b>
          {vatIncluded ? (
            <span className="text-label uppercase opacity-80">
              {m.catalog_tax_included()}
            </span>
          ) : null}
        </p>
        <AddToCart
          currency={variant.currency}
          locale={locale}
          missing={
            missing
              ? m.catalog_choose({ name: legendOf(missing, position(missing)) })
              : undefined
          }
          name={pack.name}
          price={total}
          selections={selections}
          storeId={storeId}
          variant={variant}
        />
      </aside>
    </section>
  );
}

const card =
  "grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-3.5 border border-line p-2.5 transition-colors";

function ChoiceSlot({
  chosen,
  currency,
  legend,
  locale,
  onPick,
  packId,
  slot,
  storeId,
}: {
  chosen: Picked[];
  currency: hostResult["currency"];
  legend: string;
  locale: languageCode;
  onPick: (pick: Pick, quantity: number) => void;
  packId: string;
  slot: Slot;
  storeId: string;
}) {
  const [pages, setPages] = useState<
    Record<string, { next: string | null; picks: Pickable[] }>
  >({});
  const [loading, setLoading] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState(false);
  const count = chosen.reduce((sum, { quantity }) => sum + quantity, 0);
  const single = slot.quantity === 1;
  const quantityOf = (pick: Pick) =>
    chosen.find(({ key }) => key === pick.key)?.quantity ?? 0;

  const loadMore = async (option: Collection) => {
    if (loading.has(option.id)) {
      return;
    }
    setLoading((previous) => new Set(previous).add(option.id));
    try {
      const { data, error } = await api
        .stores({ storeId })
        .products({ id: packId })
        .picks({ optionId: option.id })
        .get({
          query: { locale, cursor: pages[option.id]?.next ?? undefined },
        });
      setFailed(error !== null);
      if (data) {
        const picks = data.picks.filter(
          (pick): pick is Pickable => typeof pick.productName === "string",
        );
        setPages((previous) => ({
          ...previous,
          [option.id]: {
            next: data.next,
            picks: [...(previous[option.id]?.picks ?? []), ...picks],
          },
        }));
      }
    } catch {
      setFailed(true);
    } finally {
      setLoading((previous) => {
        const next = new Set(previous);
        next.delete(option.id);
        return next;
      });
    }
  };

  return (
    <fieldset className="grid min-w-0 gap-2.5">
      <legend className="text-label mb-2.5 uppercase">
        {legend}{" "}
        <span className="text-mute">
          ·{" "}
          {single
            ? (count && m.catalog_slot_chosen()) || m.catalog_slot_to_choose()
            : m.catalog_slot_progress({
                picked: count,
                quantity: slot.quantity,
              })}
        </span>
      </legend>
      {single ? null : (
        <p className="text-mute text-[13px]">
          {m.catalog_slot_split({ quantity: slot.quantity })}
        </p>
      )}
      {slot.options.map((option) => {
        const page = pages[option.id];
        const listed =
          "collectionId" in option
            ? (page?.picks ?? option.variants).map((pickable) =>
                pickOf(option, pickable),
              )
            : picksOf(option);
        const picks = [
          ...chosen.filter(
            ({ key, optionId }) =>
              optionId === option.id &&
              !listed.some((pick) => pick.key === key),
          ),
          ...listed,
        ];
        const more =
          "collectionId" in option &&
          (page ? page.next !== null : option.variants.length === INLINE_PICKS);
        return (
          <div className="grid gap-2.5" key={option.id}>
            <ul className="grid gap-2.5">
              {picks.map((pick) => (
                <PickRow
                  currency={currency}
                  free={slot.quantity - count}
                  image={pick.image}
                  key={pick.key}
                  name={slot.id}
                  onPick={onPick}
                  pick={pick}
                  quantity={quantityOf(pick)}
                  single={single}
                />
              ))}
            </ul>
            {more ? (
              <button
                className={`${ghost} justify-self-start`}
                disabled={loading.has(option.id)}
                onClick={() => loadMore(option)}
                type="button"
              >
                {loading.has(option.id)
                  ? m.catalog_loading()
                  : m.catalog_more_picks()}
              </button>
            ) : null}
          </div>
        );
      })}
      {failed ? (
        <p className="text-ember text-[13px]" role="alert">
          {m.catalog_more_picks_failed()}
        </p>
      ) : null}
    </fieldset>
  );
}

function PickRow({
  currency,
  free,
  image,
  name,
  onPick,
  pick,
  quantity,
  single,
}: {
  currency: hostResult["currency"];
  free: number;
  image?: string;
  name: string;
  onPick: (pick: Pick, quantity: number) => void;
  pick: Pick;
  quantity: number;
  single: boolean;
}) {
  const body = (
    <>
      <Thumb box={pick.box} image={image} />
      <span className={pick.out ? "line-through" : ""}>
        {pick.name}
        {pick.label ? <span className="text-mute"> · {pick.label}</span> : null}
      </span>
    </>
  );
  const extra = pick.out ? (
    <span className="text-label whitespace-nowrap uppercase">
      {m.catalog_sold_out()}
    </span>
  ) : (
    <span className={`whitespace-nowrap ${pick.delta ? "" : "text-mute"}`}>
      {pick.delta
        ? m.catalog_option_extra({ price: formatPrice(pick.delta, currency) })
        : m.catalog_option_included()}
    </span>
  );
  if (single) {
    return (
      <li>
        <label
          className={`${card} hover:border-ink has-checked:border-ink has-focus-visible:outline-ink cursor-pointer has-checked:bg-white/60 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-disabled:cursor-not-allowed has-disabled:opacity-55`}
        >
          <input
            checked={quantity > 0}
            className="sr-only"
            disabled={pick.out}
            name={name}
            onChange={() => onPick(pick, 1)}
            type="radio"
          />
          {body}
          {extra}
        </label>
      </li>
    );
  }
  return (
    <li
      className={`${card} ${quantity ? "border-ink bg-white/60" : ""} ${pick.out ? "opacity-55" : ""}`}
    >
      {body}
      <span className="flex items-center gap-3">
        {extra}
        <Quantity
          disabled={pick.out && !quantity}
          label={pick.name}
          max={quantity + free}
          min={0}
          onChange={(next) => onPick(pick, next)}
          value={quantity}
        />
      </span>
    </li>
  );
}

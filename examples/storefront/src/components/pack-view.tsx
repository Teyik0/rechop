import { Link } from "@tanstack/react-router";
import { useState } from "react";

import type { CartItem, Pack, Pickable } from "../lib/rechop";
import { reach, rechop, STORE_ID } from "../lib/rechop";
import { useShop } from "../lib/shop";
import { AddToCart } from "./add-to-cart";
import { Gallery } from "./gallery";
import { Price, usePrice } from "./price";
import { Quantity } from "./quantity";

type Variant = Pack["variants"][number];
type Slot = Variant["slots"][number];
type Option = Slot["options"][number];
type Collection = Extract<Option, { collectionId: string }>;

const INLINE_PICKS = 12;

interface Pick {
  key: string;
  name: string;
  optionId: string;
  out: boolean;
  slug?: string;
  surcharge: number;
  variantId?: string;
}

type Chosen = Record<string, Record<string, { pick: Pick; quantity: number }>>;

const isChoice = ({ options }: Slot) =>
  options.length > 1 || options.some((option) => "collectionId" in option);

const nameOf = (productName: string, label: string | null) =>
  label ? `${productName} · ${label}` : productName;

const fromCollection = (option: Collection, pickable: Pickable): Pick => ({
  key: `${option.id}:${pickable.variantId}`,
  name: nameOf(pickable.productName, pickable.label),
  optionId: option.id,
  out: pickable.stockState === "out",
  slug:
    pickable.productStatus === "PUBLISHED" ? pickable.productSlug : undefined,
  surcharge: option.surcharge,
  variantId: pickable.variantId,
});

const picksOf = (option: Option): Pick[] => {
  if ("collectionId" in option) {
    return option.variants.map((pickable) => fromCollection(option, pickable));
  }
  const base = {
    key: option.id,
    optionId: option.id,
    out: option.stockState === "out",
    surcharge: option.surcharge,
  };
  if ("productId" in option) {
    return [
      {
        ...base,
        name: nameOf(option.productName, option.label),
        slug:
          option.productStatus === "PUBLISHED" ? option.productSlug : undefined,
      },
    ];
  }
  return [{ ...base, name: option.name }];
};

const countIn = (chosen: Chosen, slot: Slot) =>
  Object.values(chosen[slot.id] ?? {}).reduce(
    (sum, { quantity }) => sum + quantity,
    0,
  );

export function PackView({ pack }: { pack: Pack }) {
  const { texts } = useShop();
  const [variant, setVariant] = useState(
    () =>
      pack.variants.find(({ stockState }) => stockState !== "out") ??
      pack.variants[0],
  );
  const [chosen, setChosen] = useState<Chosen>({});
  const slots = variant?.slots ?? [];
  const choices = slots.filter(isChoice);
  const picked = choices.flatMap((slot) =>
    Object.values(chosen[slot.id] ?? {}),
  );
  const complete = choices.every(
    (slot) => countIn(chosen, slot) === slot.quantity,
  );
  const price =
    (variant?.price ?? 0) +
    picked.reduce(
      (sum, { pick, quantity }) => sum + pick.surcharge * quantity,
      0,
    );
  const selections: CartItem["selections"] = picked
    .filter(({ quantity }) => quantity > 0)
    .map(({ pick, quantity }) => ({
      optionId: pick.optionId,
      quantity,
      ...(pick.variantId && { variantId: pick.variantId }),
    }));
  const blockedBy = () => {
    if (!variant) {
      return texts.notSold;
    }
    if (variant.stockState === "out") {
      return texts.outOfStock;
    }
    return complete ? undefined : texts.finishChoices;
  };
  const set = (slot: Slot, pick: Pick, quantity: number) =>
    setChosen((previous) => {
      const inSlot =
        slot.quantity === 1 ? {} : { ...(previous[slot.id] ?? {}) };
      inSlot[pick.key] = { pick, quantity };
      return { ...previous, [slot.id]: inSlot };
    });
  return (
    <article className="grid gap-10 md:grid-cols-2">
      <Gallery images={pack.images} name={pack.name} />
      <div className="grid content-start gap-6">
        <header className="grid gap-2">
          <p className="text-mute text-sm">{texts.pack}</p>
          <h1 className="text-4xl first-letter:uppercase sm:text-5xl">
            {pack.name}
          </h1>
          {variant ? (
            <p className="text-2xl">
              {complete ? (
                <Price amount={price} currency={variant.currency} />
              ) : (
                <FromPrice amount={variant.fromPrice} />
              )}
            </p>
          ) : null}
        </header>
        {pack.variants.length > 1 ? (
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-semibold">
              {texts.choose}
            </legend>
            <div className="flex flex-wrap gap-2">
              {pack.variants.map((one) => (
                <label
                  className="button-ghost has-checked:border-ink has-checked:ring-ink has-disabled:text-mute has-checked:ring-1 has-disabled:line-through"
                  key={one.id}
                >
                  <input
                    checked={one.id === variant?.id}
                    className="sr-only"
                    disabled={one.stockState === "out"}
                    name="variant"
                    onChange={() => {
                      setVariant(one);
                      setChosen({});
                    }}
                    type="radio"
                  />
                  <span className="first-letter:uppercase">{one.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
        <section aria-labelledby="contents" className="grid gap-4">
          <h2 className="text-xl" id="contents">
            {texts.inPack}
          </h2>
          <ul className="grid gap-1">
            {slots
              .filter((slot) => !isChoice(slot))
              .map((slot) => (
                <li key={slot.id}>
                  {slot.options.flatMap(picksOf).map((pick) => (
                    <PickName
                      key={pick.key}
                      pick={pick}
                      quantity={slot.quantity}
                    />
                  ))}
                </li>
              ))}
          </ul>
          {choices.map((slot) => (
            <SlotChoice
              chosen={chosen[slot.id] ?? {}}
              key={slot.id}
              onPick={(pick, quantity) => set(slot, pick, quantity)}
              packId={pack.id}
              position={choices.indexOf(slot) + 1}
              slot={slot}
            />
          ))}
        </section>
        <AddToCart
          blocked={blockedBy()}
          item={
            variant && {
              variantId: variant.id,
              ...(selections.length && { selections }),
            }
          }
        />
        {pack.perishable ? (
          <p className="text-mute text-sm">{texts.perishable}</p>
        ) : null}
        <p className="leading-relaxed whitespace-pre-line">
          {pack.description}
        </p>
      </div>
    </article>
  );
}

function PickName({ pick, quantity }: { pick: Pick; quantity: number }) {
  const { prefix } = useShop();
  const name = pick.slug ? (
    <Link
      className="link first-letter:uppercase"
      params={{ locale: prefix, slug: pick.slug }}
      to="/{-$locale}/products/$slug"
    >
      {pick.name}
    </Link>
  ) : (
    pick.name
  );
  return (
    <span>
      {quantity} × {name}
    </span>
  );
}

function SlotChoice({
  chosen,
  onPick,
  packId,
  position,
  slot,
}: {
  chosen: Chosen[string];
  onPick: (pick: Pick, quantity: number) => void;
  packId: string;
  position: number;
  slot: Slot;
}) {
  const { locale, texts } = useShop();
  const price = usePrice();
  const [loaded, setLoaded] = useState<
    Record<string, { next: string | null; picks: Pick[] }>
  >({});
  const count = Object.values(chosen).reduce(
    (sum, { quantity }) => sum + quantity,
    0,
  );
  const left = slot.quantity - count;

  const [failed, setFailed] = useState(false);
  const loadMore = async (option: Collection) => {
    setFailed(false);
    const { data, error } = await reach(() =>
      rechop.GET("/stores/{storeId}/products/{id}/picks/{optionId}", {
        params: {
          path: { storeId: STORE_ID, id: packId, optionId: option.id },
          query: {
            locale,
            ...(loaded[option.id]?.next && {
              cursor: loaded[option.id]?.next ?? undefined,
            }),
          },
        },
      }),
    );
    setFailed(Boolean(error));
    if (data) {
      setLoaded((previous) => ({
        ...previous,
        [option.id]: {
          next: data.next,
          picks: [
            ...(previous[option.id]?.picks ?? []),
            ...data.picks.map((pickable) => fromCollection(option, pickable)),
          ],
        },
      }));
    }
  };

  return (
    <fieldset className="border-line bg-card grid gap-3 rounded-(--radius-box) border p-4">
      <legend className="px-1 text-sm font-semibold">
        {texts.slotChoice(position, count, slot.quantity)}
      </legend>
      <p className="text-mute text-sm">{texts.slotHint(slot.quantity)}</p>
      {slot.options.map((option) => {
        const page = loaded[option.id];
        const listed = page
          ? [
              ...picksOf(option),
              ...page.picks.filter(
                (pick) => !picksOf(option).some(({ key }) => key === pick.key),
              ),
            ]
          : picksOf(option);
        const more =
          "collectionId" in option &&
          (page ? page.next !== null : option.variants.length === INLINE_PICKS);
        return (
          <div className="grid gap-2" key={option.id}>
            {"collectionId" in option ? (
              <p className="text-sm first-letter:uppercase">
                {option.collectionName}
              </p>
            ) : null}
            <ul className="grid gap-2">
              {listed.map((pick) => {
                const quantity = chosen[pick.key]?.quantity ?? 0;
                return (
                  <li
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3"
                    key={pick.key}
                  >
                    <span className={pick.out ? "text-mute line-through" : ""}>
                      <span className="first-letter:uppercase">
                        {pick.name}
                      </span>
                      {pick.surcharge ? (
                        <span className="text-mute ml-2 text-sm">
                          {texts.extra(price(pick.surcharge))}
                        </span>
                      ) : null}
                    </span>
                    {slot.quantity === 1 ? (
                      <label className="button-ghost has-checked:border-ink has-checked:ring-ink min-h-9 has-checked:ring-1">
                        <input
                          checked={quantity === 1}
                          className="accent-ink"
                          disabled={pick.out}
                          name={slot.id}
                          onChange={() => onPick(pick, 1)}
                          type="radio"
                        />
                        {texts.choose}
                      </label>
                    ) : (
                      <Quantity
                        label={pick.name}
                        max={pick.out ? 0 : quantity + left}
                        min={0}
                        onChange={(value) => onPick(pick, value)}
                        value={quantity}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
            {more ? (
              <button
                className="link w-fit text-sm"
                onClick={() => loadMore(option)}
                type="button"
              >
                {texts.morePicks}
              </button>
            ) : null}
          </div>
        );
      })}
      {failed ? (
        <p className="text-danger text-sm" role="alert">
          {texts.picksFailed}
        </p>
      ) : null}
    </fieldset>
  );
}

function FromPrice({ amount }: { amount: number }) {
  const { texts } = useShop();
  const price = usePrice();
  return <>{texts.from(price(amount))}</>;
}

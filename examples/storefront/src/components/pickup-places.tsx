import { formatDay, formatTime } from "../lib/format";
import type { Place } from "../lib/rechop";
import { useShop } from "../lib/shop";

const addressOf = ({ address }: Place) =>
  [address.line1, address.line2, `${address.postalCode} ${address.city}`]
    .filter(Boolean)
    .join(", ");

interface Picking {
  at: string | undefined;
  onPick: (locationId: string) => void;
  onTime: (at: string) => void;
  picked: string | undefined;
}

export function PickupPlaces({
  disabled,
  places,
  ...picking
}: Picking & { disabled: boolean; places: Place[] }) {
  const { texts } = useShop();
  return (
    <fieldset className="grid gap-3" disabled={disabled}>
      <legend className="mb-2 text-sm font-semibold">{texts.pickup}</legend>
      {places.map((place) => (
        <PlaceCard key={place.id} place={place} {...picking} />
      ))}
    </fieldset>
  );
}

function PlaceCard({
  at,
  onPick,
  onTime,
  picked,
  place,
}: Picking & { place: Place }) {
  const { locale, texts } = useShop();
  const { timeZone } = place.hours;
  const [first] = place.times;
  const open = place.available && first !== undefined;
  const checked = place.id === picked;
  const shown = at && place.times.includes(at) ? at : first;
  const when = (time: string) =>
    `${formatDay(time, locale, timeZone)}, ${formatTime(time, locale, timeZone)}`;
  const state = () => {
    if (!place.available) {
      return texts.pickupOutOfStock;
    }
    return first ? texts.pickupReady(when(first)) : texts.pickupClosed;
  };
  return (
    <div className="border-line bg-card has-checked:border-ink grid gap-3 rounded-(--radius-box) border p-4">
      <label className="grid cursor-pointer grid-cols-[auto_1fr] gap-x-3">
        <input
          checked={checked}
          className="accent-brand mt-1"
          disabled={!open}
          name="place"
          onChange={() => onPick(place.id)}
          type="radio"
        />
        <span className={open ? "" : "text-mute"}>
          <span className="block font-semibold">{place.name}</span>
          <span className="text-mute block text-sm">{addressOf(place)}</span>
          <span className="block text-sm">{state()}</span>
        </span>
      </label>
      {checked && first ? (
        <label className="grid gap-1.5 pl-7">
          <span className="text-sm font-semibold">
            {texts.pickupTime} · {formatDay(shown ?? first, locale, timeZone)}
          </span>
          <select
            className="field max-w-44 tabular-nums"
            onChange={(event) => onTime(event.target.value)}
            value={shown}
          >
            {place.times.map((time) => (
              <option key={time} value={time}>
                {formatTime(time, locale, timeZone)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {checked && place.instructions ? (
        <p className="text-mute pl-7 text-sm whitespace-pre-line">
          {place.instructions}
        </p>
      ) : null}
    </div>
  );
}

import { Combobox as ComboboxPrimitive } from "@base-ui/react";
import {
  Combobox,
  ComboboxContent,
  ComboboxItem,
  ComboboxList,
} from "@rechop/ui/components/combobox";
import { loadPlaces, readAddress } from "@rechop/ui/lib/maps";
import { useEffect, useRef, useState } from "react";

interface Hit {
  id: string;
  main: string;
  prediction: google.maps.places.PlacePrediction;
  secondary: string;
}

const ADDRESS_TYPES = ["street_address", "premise", "subpremise", "route"];

export function AddressInput({
  country,
  itemClassName,
  language,
  mapsKey,
  onPick,
  onValueChange,
  popupClassName,
  value,
  ...input
}: Omit<
  ComboboxPrimitive.Input.Props,
  "defaultValue" | "onChange" | "value"
> & {
  country?: string;
  itemClassName?: string;
  language: () => string;
  mapsKey: string | null;
  onPick: (address: Awaited<ReturnType<typeof readAddress>>) => void;
  onValueChange: (value: string) => void;
  popupClassName?: string;
  value: string;
}) {
  const [hits, setHits] = useState<Hit[]>([]);
  const [open, setOpen] = useState(false);
  const session = useRef<google.maps.places.AutocompleteSessionToken>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(0);
  const typed = useRef(value);
  useEffect(
    () => () => {
      latest.current += 1;
      clearTimeout(timer.current);
    },
    [],
  );

  useEffect(() => {
    if (value !== typed.current) {
      typed.current = value;
      latest.current += 1;
      clearTimeout(timer.current);
      setHits([]);
    }
  }, [value]);

  const suggest = async (text: string) => {
    latest.current += 1;
    const call = latest.current;
    if (!mapsKey || text.trim().length < 3) {
      setHits([]);
      return;
    }
    try {
      const spoken = language();
      const region = country?.toLowerCase();
      const places = await loadPlaces(mapsKey, spoken);
      session.current ??= new places.AutocompleteSessionToken();
      const { suggestions } =
        await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: text,
          sessionToken: session.current,
          includedPrimaryTypes: ADDRESS_TYPES,
          language: spoken,
          ...(region ? { includedRegionCodes: [region], region } : {}),
        });
      if (call === latest.current) {
        setHits(
          suggestions.flatMap(({ placePrediction: prediction }) =>
            prediction
              ? [
                  {
                    id: prediction.placeId,
                    main: String(prediction.mainText ?? prediction.text),
                    secondary: String(prediction.secondaryText ?? ""),
                    prediction,
                  },
                ]
              : [],
          ),
        );
      }
    } catch {
      if (call === latest.current) {
        setHits([]);
      }
    }
  };

  const pick = async (hit: Hit | null) => {
    if (!hit) {
      return;
    }
    latest.current += 1;
    const selection = latest.current;
    clearTimeout(timer.current);
    setHits([]);
    session.current = null;
    try {
      const address = await readAddress(hit.prediction);
      if (selection === latest.current) {
        onPick(address);
      }
    } catch {
      if (selection === latest.current) {
        onValueChange(hit.main);
      }
    }
  };

  return (
    <Combobox
      autoHighlight
      filter={null}
      inputValue={value}
      items={hits}
      itemToStringLabel={(hit: Hit) => hit.main}
      onInputValueChange={(next, { reason }) => {
        if (reason !== "input-change") {
          return;
        }
        latest.current += 1;
        typed.current = next;
        onValueChange(next);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => suggest(next), 250);
      }}
      onOpenChange={setOpen}
      onValueChange={pick}
      open={open && hits.length > 0}
      value={null}
    >
      <ComboboxPrimitive.Input maxLength={200} {...input} />
      <ComboboxContent className={popupClassName}>
        <ComboboxList>
          {(hit: Hit) => (
            <ComboboxItem className={itemClassName} key={hit.id} value={hit}>
              <span className="grid">
                {hit.main}
                <span className="text-muted-foreground text-xs">
                  {hit.secondary}
                </span>
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
        <p
          className="text-muted-foreground px-2.5 pb-1.5 text-right text-[11px]"
          translate="no"
        >
          Google Maps
        </p>
      </ComboboxContent>
    </Combobox>
  );
}

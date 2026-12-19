import { Combobox as ComboboxPrimitive } from "@base-ui/react";
import type { country } from "@rechop/server/modules/stores/model";
import {
  Combobox,
  ComboboxContent,
  ComboboxItem,
  ComboboxList,
} from "@rechop/ui/components/combobox";
import { useLocale } from "@teyik0/furin";
import { useEffect, useId, useRef, useState } from "react";

import { FormField } from "../../../components/form";
import { Input } from "../../../components/ui/input";
import { loadPlaces, readAddress } from "../../../lib/maps";
import { m } from "../../../paraglide/messages";

interface Hit {
  id: string;
  main: string;
  prediction: google.maps.places.PlacePrediction;
  secondary: string;
}

const ADDRESS_TYPES = ["street_address", "premise", "subpremise", "route"];

export function Street({
  country: shipped,
  errors,
  invalid,
  mapsKey,
  name,
  onBlur,
  onChange,
  onPick,
  value,
}: {
  country: country;
  errors: ({ message?: string } | undefined)[];
  invalid: boolean;
  mapsKey: string | null;
  name: string;
  onBlur: () => void;
  onChange: (value: string) => void;
  onPick: (address: Awaited<ReturnType<typeof readAddress>>) => void;
  value: string;
}) {
  const id = useId();
  const locale = useLocale();
  const [hits, setHits] = useState<Hit[]>([]);
  const [open, setOpen] = useState(false);
  const session = useRef<google.maps.places.AutocompleteSessionToken>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(0);
  useEffect(
    () => () => {
      latest.current += 1;
      clearTimeout(timer.current);
    },
    [],
  );

  const suggest = async (input: string) => {
    latest.current += 1;
    const call = latest.current;
    if (!mapsKey || input.trim().length < 3) {
      setHits([]);
      return;
    }
    try {
      const places = await loadPlaces(mapsKey, locale);
      session.current ??= new places.AutocompleteSessionToken();
      const { suggestions } =
        await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input,
          sessionToken: session.current,
          includedPrimaryTypes: ADDRESS_TYPES,
          includedRegionCodes: [shipped.toLowerCase()],
          language: locale,
          region: shipped.toLowerCase(),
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
        onChange(hit.main);
      }
    }
  };

  return (
    <FormField
      errors={errors}
      htmlFor={id}
      invalid={invalid}
      label={m.checkout_street_label()}
    >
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
          onChange(next);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => suggest(next), 250);
        }}
        onOpenChange={setOpen}
        onValueChange={pick}
        open={open && hits.length > 0}
        value={null}
      >
        <ComboboxPrimitive.Input
          aria-invalid={invalid}
          autoComplete="shipping address-line1"
          id={id}
          maxLength={200}
          name={name}
          onBlur={onBlur}
          placeholder={m.checkout_street_placeholder()}
          render={<Input />}
        />
        <ComboboxContent className="rounded-none">
          <ComboboxList>
            {(hit: Hit) => (
              <ComboboxItem className="rounded-none" key={hit.id} value={hit}>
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
    </FormField>
  );
}

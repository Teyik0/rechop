import { Combobox as ComboboxPrimitive } from "@base-ui/react";
import {
  Combobox,
  ComboboxContent,
  ComboboxItem,
  ComboboxList,
} from "@rechop/ui/components/combobox";
import { useEffect, useRef, useState } from "react";

interface Address {
  city: string;
  line1: string;
  postalCode: string;
  region: string;
}

interface Hit {
  id: string;
  main: string;
  secondary: string;
}

export function AddressInput({
  itemClassName,
  onPick,
  onValueChange,
  popupClassName,
  read,
  suggest,
  value,
  ...input
}: Omit<
  ComboboxPrimitive.Input.Props,
  "defaultValue" | "onChange" | "value"
> & {
  itemClassName?: string;
  onPick: (address: Address) => void;
  onValueChange: (value: string) => void;
  popupClassName?: string;
  read: (id: string, session: string) => Promise<Address | null>;
  suggest: (typed: string, session: string) => Promise<Hit[]>;
  value: string;
}) {
  const [hits, setHits] = useState<Hit[]>([]);
  const [open, setOpen] = useState(false);
  const session = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(0);
  useEffect(
    () => () => {
      latest.current += 1;
      clearTimeout(timer.current);
    },
    [],
  );

  const search = async (typed: string) => {
    latest.current += 1;
    const call = latest.current;
    if (typed.trim().length < 3) {
      setHits([]);
      return;
    }
    session.current ||= crypto.randomUUID();
    let found: Hit[] = [];
    try {
      found = await suggest(typed, session.current);
    } catch {
      found = [];
    }
    if (call === latest.current) {
      setHits(found);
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
    const searched = session.current;
    session.current = "";
    let address: Address | null = null;
    try {
      address = await read(hit.id, searched);
    } catch {
      address = null;
    }
    if (selection !== latest.current) {
      return;
    }
    onPick(
      address
        ? { ...address, line1: address.line1 || hit.main }
        : { line1: hit.main, postalCode: "", city: "", region: "" },
    );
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
        onValueChange(next);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => search(next), 250);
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

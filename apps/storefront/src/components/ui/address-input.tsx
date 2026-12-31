import { Combobox } from "@base-ui/react/combobox";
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
  onPick,
  onValueChange,
  read,
  suggest,
  value,
  ...input
}: Omit<Combobox.Input.Props, "defaultValue" | "onChange" | "value"> & {
  onPick: (address: Address) => void;
  onValueChange: (value: string) => void;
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
    <Combobox.Root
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
      <Combobox.Input maxLength={200} {...input} />
      <Combobox.Portal>
        <Combobox.Positioner
          align="start"
          className="isolate z-50"
          side="bottom"
          sideOffset={6}
        >
          <Combobox.Popup className="bg-soft text-ink ring-ink/10 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2 relative max-h-(--available-height) w-(--anchor-width) max-w-(--available-width) min-w-[calc(var(--anchor-width)+--spacing(7))] origin-(--transform-origin) overflow-hidden shadow-md ring-1 duration-100">
            <Combobox.List className="max-h-[min(calc(--spacing(72)---spacing(9)),calc(var(--available-height)---spacing(9)))] scroll-py-1 [scrollbar-width:none] overflow-y-auto overscroll-contain p-1">
              {(hit: Hit) => (
                <Combobox.Item
                  className="data-highlighted:bg-ink/8 relative flex w-full cursor-default items-center gap-2 py-1 pr-8 pl-1.5 text-sm outline-hidden select-none"
                  key={hit.id}
                  value={hit}
                >
                  <span className="grid">
                    {hit.main}
                    <span className="text-mute text-xs">{hit.secondary}</span>
                  </span>
                </Combobox.Item>
              )}
            </Combobox.List>
            <p
              className="text-mute px-2.5 pb-1.5 text-right text-[11px]"
              translate="no"
            >
              Google Maps
            </p>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}

import { Button } from "@spice-world/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  MENU_CONTENT,
  MENU_ITEM,
  MENU_LABEL,
} from "@spice-world/ui/components/dropdown-menu";
import { Input } from "@spice-world/ui/components/input";
import { ArrowUpDownIcon, SearchIcon, XIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import {
  useEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
} from "react";

import { formatCount } from "../lib/format";

export function useQueryState<Query extends object>(
  query: Query,
  go: (search: Query) => Promise<void>,
) {
  const [, startTransition] = useTransition();
  const [current, setCurrent] = useOptimistic(
    query,
    (state, patch: Partial<Query>) => ({ ...state, ...patch }),
  );
  const latest = useRef(current);
  useEffect(() => {
    latest.current = current;
  });
  const update = (patch: Partial<Query>) => {
    const search = { ...latest.current, ...patch };
    latest.current = search;
    startTransition(async () => {
      setCurrent(patch);
      await go(search);
    });
  };
  return [current, update] as const;
}

const trimmed = (text: string) => text.trim() || undefined;

export function SearchInput({
  value,
  onSearch,
  normalize = trimmed,
  ...props
}: Omit<ComponentProps<typeof Input>, "value" | "onChange"> & {
  value: string | undefined;
  onSearch: (value: string | undefined) => void;
  normalize?: (text: string) => string | undefined;
}) {
  const [text, setText] = useState(value ?? "");
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    if (value !== normalize(text)) {
      setText(value ?? "");
    }
  }
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined);
  const input = useRef<HTMLInputElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a search changed elsewhere cancels the pending one
  useEffect(() => () => clearTimeout(debounce.current), [value]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.key === "/" && !target.closest("input, textarea, select")) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="relative w-full sm:w-72">
      <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
      <Input
        aria-keyshortcuts="/"
        autoComplete="off"
        className="bg-card pr-8 pl-8"
        onChange={(e) => {
          setText(e.target.value);
          clearTimeout(debounce.current);
          const next = normalize(e.target.value);
          debounce.current = setTimeout(() => onSearch(next), 300);
        }}
        ref={input}
        spellCheck={false}
        type="search"
        value={text}
        {...props}
      />
      <kbd className="text-muted-foreground bg-card pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border px-1.5 font-mono text-[11px]">
        /
      </kbd>
    </div>
  );
}

export function MenuCount({ value }: { value: number }) {
  return (
    <span className="text-muted-foreground ml-auto text-xs tabular-nums">
      {formatCount(value)}
    </span>
  );
}

export function FilterGroup({ children }: { children: ReactNode }) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel className={MENU_LABEL}>Filter</DropdownMenuLabel>
      {children}
    </DropdownMenuGroup>
  );
}

export function SortMenu<Key extends string>({
  sorts,
  sortBy,
  sortDir,
  onChange,
}: {
  sorts: Record<Key, string>;
  sortBy: Key;
  sortDir: "asc" | "desc";
  onChange: (patch: { sortBy?: Key; sortDir?: "asc" | "desc" }) => void;
}) {
  const keys = Object.keys(sorts) as Key[];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" />}>
        <ArrowUpDownIcon data-icon="inline-start" />
        {sorts[sortBy]}
      </DropdownMenuTrigger>
      <DropdownMenuContent className={MENU_CONTENT}>
        <DropdownMenuGroup>
          <DropdownMenuLabel className={MENU_LABEL}>Sort</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            onValueChange={(value) =>
              onChange({ sortBy: keys.find((key) => key === value) })
            }
            value={sortBy}
          >
            {keys.map((key) => (
              <DropdownMenuRadioItem
                className={MENU_ITEM}
                key={key}
                value={key}
              >
                {sorts[key]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuRadioGroup
            onValueChange={(value) =>
              onChange({ sortDir: value === "asc" ? "asc" : "desc" })
            }
            value={sortDir}
          >
            <DropdownMenuRadioItem className={MENU_ITEM} value="asc">
              Ascending
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem className={MENU_ITEM} value="desc">
              Descending
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Shortcut({
  active,
  children,
  className = "",
  onClick,
}: {
  active: boolean;
  children: ReactNode;
  className?: string;
  onClick: () => void;
}) {
  return (
    <button
      aria-pressed={active}
      className={`${className} cursor-pointer tabular-nums underline decoration-current/40 underline-offset-3 hover:decoration-current`}
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
}

export interface Chip {
  key: string;
  onRemove: () => void;
  text: string;
}

export function ActiveFilters({
  children,
  chips,
  onClear,
}: {
  children: ReactNode;
  chips: Chip[];
  onClear: () => void;
}) {
  return (
    <div className="flex min-h-7 flex-wrap items-center gap-1.5">
      <p className="text-muted-foreground text-sm">{children}</p>
      {chips.length ? (
        <>
          <span aria-hidden className="text-muted-foreground">
            ·
          </span>
          {chips.map(({ key, text, onRemove }) => (
            <span
              className="bg-muted inline-flex h-7 items-center gap-1 rounded-full pr-1 pl-3 text-xs font-medium"
              key={key}
            >
              {text}
              <Button
                aria-label={`Remove ${text}`}
                className="size-5 rounded-full"
                onClick={onRemove}
                size="icon-xs"
                variant="ghost"
              >
                <XIcon />
              </Button>
            </span>
          ))}
          <Button
            className="text-muted-foreground underline underline-offset-3"
            onClick={onClear}
            size="xs"
            variant="link"
          >
            Clear All
          </Button>
        </>
      ) : null}
    </div>
  );
}

import { Button } from "@rechop/ui/components/button";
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
} from "@rechop/ui/components/dropdown-menu";
import { Input } from "@rechop/ui/components/input";
import {
  ArrowDownIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import {
  useEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
} from "react";

import type { Counted } from "../lib/format";
import { formatCount } from "../lib/format";
import { m } from "../paraglide/messages";

export type QueryState<Query extends object> = readonly [
  Query,
  (patch: Partial<Query>) => void,
];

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
  className = "sm:w-72",
  ...props
}: Omit<ComponentProps<typeof Input>, "value" | "onChange" | "onBlur"> & {
  value: string | undefined;
  onSearch: (value: string | undefined) => void;
  normalize?: (text: string) => string | undefined;
}) {
  const [text, setText] = useState(value ?? "");
  const [sent, setSent] = useState(value);
  if (value !== sent) {
    setSent(value);
    setText(value ?? "");
  }
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const commit = (next: string | undefined) => {
    clearTimeout(debounce.current);
    setSent(next);
    onSearch(next);
  };
  useEffect(() => {
    if (normalize(text) === value) {
      clearTimeout(debounce.current);
    }
  }, [normalize, text, value]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        e.key === "/" &&
        !(e.metaKey || e.ctrlKey || e.altKey) &&
        !target.closest("input, textarea, select, [contenteditable]")
      ) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      clearTimeout(debounce.current);
    };
  }, []);

  return (
    <div className={`relative w-full ${className}`}>
      <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
      <Input
        aria-keyshortcuts="/"
        autoComplete="off"
        className="bg-card pr-8 pl-8"
        onBlur={() => {
          if (normalize(text) !== sent) {
            commit(normalize(text));
          }
        }}
        onChange={(e) => {
          setText(e.target.value);
          clearTimeout(debounce.current);
          const next = normalize(e.target.value);
          debounce.current = setTimeout(() => commit(next), 300);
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

export function MenuCount({ value }: { value: Counted | undefined }) {
  return value === undefined ? null : (
    <span className="text-muted-foreground ml-auto text-xs tabular-nums">
      {formatCount(value)}
    </span>
  );
}

export function FilterGroup({ children }: { children: ReactNode }) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel className={MENU_LABEL}>
        {m.common_filter()}
      </DropdownMenuLabel>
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
  sortDir: SortDir;
  onChange: (patch: { sortBy?: Key; sortDir?: SortDir }) => void;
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
          <DropdownMenuLabel className={MENU_LABEL}>
            {m.common_sort()}
          </DropdownMenuLabel>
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
              {m.common_ascending()}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem className={MENU_ITEM} value="desc">
              {m.common_descending()}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type SortDir = "asc" | "desc";
export type SortOption<Key extends string> = readonly [Key, SortDir, string];

export function ColumnHeader<Key extends string>({
  align = "start",
  children,
  filtered = false,
  onSort,
  sortBy,
  sortDir,
  sorts = [],
  title,
}: {
  align?: "start" | "end";
  children?: ReactNode;
  filtered?: boolean;
  onSort?: (patch: { sortBy: Key; sortDir: SortDir }) => void;
  sortBy?: Key;
  sortDir?: SortDir;
  sorts?: SortOption<Key>[];
  title: string;
}) {
  const sorted = sorts.some(([by]) => by === sortBy);
  const SortIcon = sortDir === "asc" ? ArrowUpIcon : ArrowDownIcon;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            className={`group -mx-2.5 h-7 px-2.5 ${filtered || sorted ? "" : "text-muted-foreground"}`}
            size="sm"
            variant="ghost"
          />
        }
      >
        {title}
        {filtered ? (
          <span
            aria-label={m.common_filtered()}
            className="bg-primary size-1.5 rounded-full"
            role="img"
          />
        ) : null}
        {sorted ? (
          <SortIcon
            aria-label={
              sortDir === "asc"
                ? m.common_sorted_ascending()
                : m.common_sorted_descending()
            }
          />
        ) : (
          <ChevronDownIcon className="opacity-0 transition-opacity group-hover:opacity-50 group-focus-visible:opacity-50 group-data-popup-open:opacity-50" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className={MENU_CONTENT}>
        {sorts.length > 0 ? (
          <DropdownMenuGroup>
            <DropdownMenuLabel className={MENU_LABEL}>
              {m.common_sort()}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              onValueChange={(value) => {
                const pick = sorts.find(
                  ([by, dir]) => `${by}:${dir}` === value,
                );
                if (pick) {
                  onSort?.({ sortBy: pick[0], sortDir: pick[1] });
                }
              }}
              value={`${sortBy}:${sortDir}`}
            >
              {sorts.map(([by, dir, text]) => (
                <DropdownMenuRadioItem
                  className={MENU_ITEM}
                  key={text}
                  value={`${by}:${dir}`}
                >
                  {text}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        ) : null}
        {sorts.length > 0 && children ? <DropdownMenuSeparator /> : null}
        {children}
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
                aria-label={m.common_filter_remove({ filter: text })}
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
            {m.common_filters_clear()}
          </Button>
        </>
      ) : null}
    </div>
  );
}

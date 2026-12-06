import { Skeleton } from "@spice-world/ui/components/skeleton";
import { Await } from "@teyik0/furin/client";
import type { ReactNode } from "react";
import { Suspense, useDeferredValue, useSyncExternalStore } from "react";

const ROWS = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;

const subscribeNothing = () => () => undefined;

export function Deferred<T>({
  children,
  errorElement,
  fallback,
  resolve,
}: {
  children: (value: T, stale: boolean) => ReactNode;
  errorElement?: ReactNode;
  fallback: ReactNode;
  resolve: Promise<T>;
}) {
  const mountedAfterHydration = useSyncExternalStore<boolean>(
    subscribeNothing,
    () => true,
    () => false,
  );
  const shown = useDeferredValue<Promise<T> | null>(
    resolve,
    mountedAfterHydration ? null : resolve,
  );
  return (
    <Suspense fallback={fallback}>
      {shown ? (
        <Await errorElement={errorElement} resolve={shown}>
          {(value) => children(value, shown !== resolve)}
        </Await>
      ) : (
        fallback
      )}
    </Suspense>
  );
}

export function StatsSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="bg-border grid grid-cols-2 gap-px overflow-hidden rounded-xl border md:grid-cols-4"
    >
      {ROWS.slice(0, 4).map((key) => (
        <div className="bg-card grid gap-2 px-4 py-3" key={key}>
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-6 w-24" />
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-8 w-full sm:w-72" />
        <Skeleton className="h-8 w-48" />
      </div>
      <div className="bg-card divide-y overflow-hidden rounded-xl border">
        {ROWS.map((key) => (
          <div className="flex items-center gap-3 px-4 py-3" key={key}>
            <Skeleton className="size-9 shrink-0" />
            <Skeleton className="h-4 flex-1" />
            <Skeleton className="hidden h-4 w-24 sm:block" />
            <Skeleton className="h-4 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ListSkeleton() {
  return (
    <>
      <StatsSkeleton />
      <TableSkeleton />
    </>
  );
}

export function EditorSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="mx-auto grid w-full max-w-6xl items-start gap-6 @3xl/main:grid-cols-[minmax(0,1fr)_20rem]"
    >
      <div className="grid gap-6">
        <Skeleton className="h-72 rounded-xl" />
        <Skeleton className="h-56 rounded-xl" />
      </div>
      <div className="grid gap-6">
        <Skeleton className="h-40 rounded-xl" />
        <Skeleton className="h-32 rounded-xl" />
      </div>
    </div>
  );
}

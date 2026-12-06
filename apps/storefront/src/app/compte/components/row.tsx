import { Await } from "@teyik0/furin/client";
import { useRouter } from "@teyik0/furin/link";
import type { ReactNode } from "react";
import { Suspense, useActionState } from "react";

export function Section({
  children,
  id,
  title,
}: {
  children: ReactNode;
  id: string;
  title: string;
}) {
  return (
    <section className="scroll-mt-16" id={id}>
      <h2 className="text-title mb-7">{title}</h2>
      {children}
    </section>
  );
}

export function Deferred<T>({
  children,
  fallback = (
    <div
      aria-busy="true"
      className="border-ink bg-line/40 h-32 animate-pulse border-t"
    />
  ),
  resolve,
}: {
  children: (value: T) => ReactNode;
  fallback?: ReactNode;
  resolve: Promise<T>;
}) {
  return (
    <Suspense fallback={fallback}>
      <Await
        errorElement={
          <div className="border-ink border-t pt-6">
            <Failure>Chargement impossible. Rechargez la page.</Failure>
          </div>
        }
        resolve={resolve}
      >
        {children}
      </Await>
    </Suspense>
  );
}

export function Row({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  return (
    <div className="border-line grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1 border-b py-5 md:grid-cols-[200px_minmax(0,1fr)_auto] md:gap-x-6">
      <h3 className="text-label col-span-full uppercase opacity-80 md:col-span-1">
        {label}
      </h3>
      {children}
    </div>
  );
}

export function Value({
  children,
  note,
}: {
  children: ReactNode;
  note?: ReactNode;
}) {
  return (
    <p className="min-w-0 text-[17px] tracking-[-0.01em] wrap-anywhere">
      {children}
      {note ? (
        <span className="text-mute block text-[13px] tracking-normal">
          {note}
        </span>
      ) : null}
    </p>
  );
}

export function Item({
  action,
  detail,
  name,
}: {
  action: ReactNode;
  detail: string;
  name: string;
}) {
  return (
    <li className="border-line flex items-center justify-between gap-4 border-t py-3.5 first:border-t-0">
      <span className="min-w-0">
        <span className="block">{name}</span>
        <span className="text-mute text-[13px]">{detail}</span>
      </span>
      {action}
    </li>
  );
}

export function Failure({ children }: { children: ReactNode }) {
  return (
    <p className="text-ember basis-full text-[13px]" role="alert">
      {children}
    </p>
  );
}

export function Action({
  children,
  className,
  run,
}: {
  children: ReactNode;
  className: string;
  run: () => Promise<{ message?: string } | null | undefined>;
}) {
  const { refresh } = useRouter();
  const [error, action, pending] = useActionState<string | undefined>(
    async () => {
      const failure = await run();
      if (!failure) {
        await refresh();
        return;
      }
      return failure.message || "Action impossible. Réessayez.";
    },
    undefined,
  );
  return (
    <form action={action} className="grid justify-items-start gap-1.5">
      <button className={className} disabled={pending} type="submit">
        {children}
      </button>
      {error && !pending ? <Failure>{error}</Failure> : null}
    </form>
  );
}

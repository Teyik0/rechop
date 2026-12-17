import { Button } from "@rechop/ui/components/button";
import { Spinner } from "@rechop/ui/components/spinner";
import { useEffect, useRef } from "react";

import { formatCount } from "../lib/format";

export function LoadMore({
  error,
  fetchNext,
  hasNext,
  isFetching,
  loaded,
  total,
}: {
  error: unknown;
  fetchNext: () => void;
  hasNext: boolean;
  isFetching: boolean;
  loaded: number;
  total: number | undefined;
}) {
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = sentinel.current;
    if (!(node && hasNext) || isFetching || error) {
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        observer.disconnect();
        fetchNext();
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [error, fetchNext, hasNext, isFetching]);

  return (
    <div
      className="text-muted-foreground flex h-8 items-center justify-center gap-2 text-xs tabular-nums"
      ref={sentinel}
    >
      {isFetching ? <Spinner /> : null}
      Showing {formatCount(loaded)}
      {total === undefined ? null : ` of ${formatCount(total)}`}
      {error ? (
        <Button onClick={fetchNext} size="xs" variant="outline">
          Couldn’t load more. Retry
        </Button>
      ) : null}
    </div>
  );
}

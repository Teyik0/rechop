import { SKIP_MAX } from "@rechop/server/modules/shared";
import { Button } from "@rechop/ui/components/button";
import { Spinner } from "@rechop/ui/components/spinner";
import { useEffect, useRef } from "react";

import type { Counted } from "../lib/format";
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
  total: Counted | undefined;
}) {
  const sentinel = useRef<HTMLDivElement>(null);
  const full = hasNext && loaded > SKIP_MAX;

  useEffect(() => {
    const node = sentinel.current;
    if (!(node && hasNext) || full || isFetching || error) {
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) {
        observer.disconnect();
        fetchNext();
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [error, fetchNext, full, hasNext, isFetching]);

  return (
    <div
      className="text-muted-foreground flex h-8 items-center justify-center gap-2 text-xs tabular-nums"
      ref={sentinel}
    >
      {isFetching ? <Spinner /> : null}
      {full
        ? `Showing the first ${formatCount(loaded)}. Search or filter to see the others.`
        : `Showing ${formatCount(loaded)}${total === undefined ? "" : ` of ${formatCount(total)}`}`}
      {error ? (
        <Button onClick={fetchNext} size="xs" variant="outline">
          Couldn’t load more. Retry
        </Button>
      ) : null}
    </div>
  );
}

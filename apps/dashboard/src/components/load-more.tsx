import { SKIP_MAX } from "@rechop/server/modules/constants";
import { Button } from "@rechop/ui/components/button";
import { Spinner } from "@rechop/ui/components/spinner";
import { useEffect, useRef } from "react";

import type { Counted } from "../lib/format";
import { formatCount } from "../lib/format";
import { m } from "../paraglide/messages";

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
      {progress({ full, loaded, total })}
      {error ? (
        <Button onClick={fetchNext} size="xs" variant="outline">
          {m.common_load_more_failed()}
        </Button>
      ) : null}
    </div>
  );
}

function progress({
  full,
  loaded,
  total,
}: {
  full: boolean;
  loaded: number;
  total?: Counted;
}): string {
  const shown = formatCount(loaded);
  if (full) {
    return m.common_showing_first({ loaded: shown });
  }
  return total === undefined
    ? m.common_showing({ loaded: shown })
    : m.common_showing_of({ loaded: shown, total: formatCount(total) });
}

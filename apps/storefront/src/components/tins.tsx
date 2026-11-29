import { useEffect, useState } from "react";

import type { Label, Layout } from "../three/tin";

const SIZE = {
  hero: { height: 463, width: 720 },
  trio: { height: 420, width: 650 },
} as const;

export function Tins({ labels, layout }: { labels: Label[]; layout: Layout }) {
  const [src, setSrc] = useState<string>();

  useEffect(() => {
    let url: string | undefined;
    let cancelled = false;
    const render = async () => {
      const { renderTins } = await import("../three/tin");
      const next = URL.createObjectURL(await renderTins(labels, layout));
      if (cancelled) {
        URL.revokeObjectURL(next);
        return;
      }
      url = next;
      setSrc(next);
    };
    render();
    return () => {
      cancelled = true;
      if (url) {
        URL.revokeObjectURL(url);
      }
    };
  }, [labels, layout]);

  return (
    <img
      alt=""
      className={`tins ${layout}`}
      data-ready={src ? "" : undefined}
      height={SIZE[layout].height}
      src={src}
      width={SIZE[layout].width}
    />
  );
}

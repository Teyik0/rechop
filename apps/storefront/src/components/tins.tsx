import { useEffect, useRef, useState } from "react";

import type { Label, Layout } from "../three/tin";

const SIZE = {
  hero: { height: 463, width: 720 },
  trio: { height: 420, width: 650 },
} as const;

export function Tins({ labels, layout }: { labels: Label[]; layout: Layout }) {
  const image = useRef<HTMLImageElement>(null);
  const [src, setSrc] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let url: string | undefined;
    let cancelled = false;
    const render = async () => {
      try {
        const { renderTins } = await import("../three/tin");
        const next = URL.createObjectURL(await renderTins(labels, layout));
        if (cancelled) {
          URL.revokeObjectURL(next);
          return;
        }
        url = next;
        setSrc(next);
      } catch {
        setFailed(!cancelled);
      }
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          observer.disconnect();
          render();
        }
      },
      { rootMargin: "300px" },
    );
    if (image.current) {
      observer.observe(image.current);
    }
    return () => {
      cancelled = true;
      observer.disconnect();
      if (url) {
        URL.revokeObjectURL(url);
      }
    };
  }, [labels, layout]);

  if (failed) {
    return null;
  }
  return (
    <img
      alt=""
      className={`tins tins-${layout}`}
      data-ready={src ? "" : undefined}
      height={SIZE[layout].height}
      ref={image}
      src={src}
      width={SIZE[layout].width}
    />
  );
}

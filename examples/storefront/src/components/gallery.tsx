import { useState } from "react";

import type { Product } from "../lib/rechop";

export function Gallery({
  images,
  name,
}: {
  images: Product["images"];
  name: string;
}) {
  const [shown, setShown] = useState(0);
  const image = images[shown] ?? images[0];
  if (!image) {
    return (
      <div className="bg-card border-line aspect-square rounded-(--radius-box) border" />
    );
  }
  return (
    <div className="grid content-start gap-3">
      <img
        alt={name}
        className="bg-card border-line aspect-square w-full rounded-(--radius-box) border object-cover"
        height={900}
        src={image.urlLarge}
        width={900}
      />
      {images.length > 1 ? (
        <ul className="flex flex-wrap gap-2">
          {images.map((one, index) => (
            <li key={one.id}>
              <button
                aria-label={`${name} ${index + 1}`}
                aria-pressed={index === shown}
                className="border-line aria-pressed:border-ink block size-16 overflow-hidden rounded-(--radius-box) border-2"
                onClick={() => setShown(index)}
                type="button"
              >
                <img
                  alt=""
                  className="size-full object-cover"
                  height={64}
                  src={one.urlThumb}
                  width={64}
                />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

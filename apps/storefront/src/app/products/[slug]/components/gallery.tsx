import type { publicProductResult } from "@rechop/server/modules/products/model";
import { useRef, useState } from "react";

import { shot } from "../../../../lib/styles";
import { m } from "../../../../paraglide/messages";

type Image = publicProductResult["images"][number];

interface Shown {
  images: Image[];
  name: string;
}

export function Gallery({
  images,
  name,
  variant,
}: Shown & { variant?: { images: { imageId: string }[] } }) {
  const own = (variant?.images ?? []).flatMap(
    ({ imageId }) => images.find(({ id }) => id === imageId) ?? [],
  );
  const shown = own.length ? own : images;
  if (!shown.length) {
    return (
      <div
        aria-hidden="true"
        className={`${shot} aspect-square max-md:hidden`}
      />
    );
  }
  return (
    <Track images={shown} key={shown.map(({ id }) => id).join()} name={name} />
  );
}

function Track({ images, name }: Shown) {
  const track = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const many = images.length > 1;
  return (
    <div className="grid gap-3">
      <div className="relative">
        <div
          aria-label={m.catalog_gallery()}
          className="flex snap-x snap-mandatory [scrollbar-width:none] overflow-x-auto scroll-smooth motion-reduce:scroll-auto"
          onScroll={(event) =>
            setCurrent(
              Math.round(
                event.currentTarget.scrollLeft /
                  event.currentTarget.clientWidth,
              ),
            )
          }
          ref={track}
          role="region"
          tabIndex={many ? 0 : undefined}
        >
          {images.map((image, index) => (
            <div
              className={`${shot} aspect-square flex-[0_0_100%] snap-start`}
              key={image.id}
            >
              <img
                alt={
                  many
                    ? m.catalog_photo_alt({
                        index: index + 1,
                        name,
                        total: images.length,
                      })
                    : name
                }
                className="size-full object-cover mix-blend-multiply"
                fetchPriority={index ? undefined : "high"}
                height={1200}
                loading={index ? "lazy" : undefined}
                sizes="(max-width: 900px) 100vw, 58vw"
                src={image.urlLarge}
                srcSet={`${image.urlMedium} 500w, ${image.urlLarge} 1200w`}
                width={1200}
              />
            </div>
          ))}
        </div>
        {many ? (
          <span className="bg-soft/92 text-label absolute right-3 bottom-3 px-2 py-[3px] tabular-nums">
            {current + 1} / {images.length}
          </span>
        ) : null}
      </div>
      {many ? (
        <ul className="px-gutter flex gap-2 overflow-x-auto md:gap-2.5 md:px-0">
          {images.map((image, index) => (
            <li key={image.id}>
              <button
                aria-current={index === current || undefined}
                aria-label={m.catalog_photo({ index: index + 1 })}
                className={`${shot} aria-[current]:outline-ink aspect-square w-14 cursor-pointer opacity-60 transition-opacity hover:opacity-100 aria-[current]:opacity-100 aria-[current]:outline aria-[current]:outline-offset-3 md:w-[88px]`}
                onClick={() =>
                  track.current?.scrollTo({
                    left: index * track.current.clientWidth,
                  })
                }
                type="button"
              >
                <img
                  alt=""
                  className="size-full object-cover mix-blend-multiply"
                  height={128}
                  loading="lazy"
                  src={image.urlThumb}
                  width={128}
                />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

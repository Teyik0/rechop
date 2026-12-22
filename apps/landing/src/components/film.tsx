import { useRef, useState } from "react";

import type { Content } from "../content/model";
import type { SiteLocale } from "../lib/site";
import { FILMS } from "../lib/site";

export function Film({
  film,
  locale,
}: {
  film: Content["film"];
  locale: SiteLocale;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  return (
    <div className="bg-field relative aspect-video overflow-hidden rounded-2xl shadow-[0_40px_90px_rgb(0_0_0/0.45)] sm:rounded-3xl">
      <video
        className="size-full"
        controls={started}
        key={locale}
        onPlay={() => setStarted(true)}
        playsInline
        poster={`/public/film/poster-${locale}.webp`}
        preload="none"
        ref={video}
        src={FILMS[locale]}
      >
        <track
          kind="captions"
          label={film.captions}
          src={`/public/film/rechop-${locale}.vtt`}
          srcLang={locale}
        />
      </video>
      {started ? null : (
        <button
          aria-label={film.play}
          className="group absolute inset-0 grid place-items-center"
          onClick={() => video.current?.play()}
          type="button"
        >
          <span className="bg-night grid size-20 place-items-center rounded-full shadow-[0_12px_40px_rgb(0_0_0/0.4)] transition-transform duration-300 group-hover:scale-110 sm:size-28">
            <svg
              aria-hidden="true"
              className="text-saffron ml-1.5 size-9 sm:size-12"
              fill="currentColor"
              viewBox="0 0 24 24"
            >
              <path d="M6 3.9c0-1.2 1.3-1.9 2.3-1.3l13 8.1a1.5 1.5 0 0 1 0 2.6l-13 8.1c-1 .6-2.3-.1-2.3-1.3z" />
            </svg>
          </span>
        </button>
      )}
    </div>
  );
}

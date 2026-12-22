import type { ReactNode } from "react";
import { useState } from "react";

import type { Content } from "../content/model";
import type { SiteLocale } from "../lib/site";

const LABELS = [
  { code: "EN", label: "turmeric", name: "turmeric from alleppey" },
  { code: "FR", label: "curcuma", name: "curcuma du kerala" },
  { code: "DE", label: "kurkuma", name: "kurkuma aus alleppey" },
] as const;

function Jar({ label }: { label: string }) {
  return (
    <svg
      aria-hidden="true"
      className="mx-auto h-auto w-full max-w-72 md:max-w-120"
      viewBox="0 0 320 370"
    >
      <defs>
        <linearGradient id="jar-glass">
          <stop offset="0" stopColor="#d68f24" />
          <stop offset="0.32" stopColor="#f6c057" />
          <stop offset="1" stopColor="#c98224" />
        </linearGradient>
        <linearGradient id="jar-label">
          <stop offset="0" stopColor="#d9d0c1" />
          <stop offset="0.35" stopColor="#fdfaf3" />
          <stop offset="1" stopColor="#cdc3b2" />
        </linearGradient>
        <linearGradient id="jar-lid">
          <stop offset="0" stopColor="#9d4425" />
          <stop offset="0.35" stopColor="#d26a43" />
          <stop offset="1" stopColor="#8f3c20" />
        </linearGradient>
        <clipPath id="jar-band">
          <path d="M22 170a138 42 0 0 0 276 0v112a138 42 0 0 1-276 0z" />
        </clipPath>
      </defs>
      <ellipse
        cx="176"
        cy="322"
        fill="#2b241f"
        opacity="0.16"
        rx="146"
        ry="40"
      />
      <path
        d="M22 142C22 116 40 104 58 98h204c18 6 36 18 36 44v168c0 30-62 46-138 46S22 340 22 310z"
        fill="url(#jar-glass)"
      />
      <path
        d="M22 170a138 42 0 0 0 276 0v112a138 42 0 0 1-276 0z"
        fill="url(#jar-label)"
      />
      <path
        d="M22 264a138 42 0 0 0 276 0v9a138 42 0 0 1-276 0z"
        fill="#c8603a"
      />
      <g clipPath="url(#jar-band)">
        <text
          className="motion-safe:animate-[turns_0.6s_var(--ease-settle)]"
          fill="#2b241f"
          fontSize="50"
          fontWeight="800"
          key={label}
          letterSpacing="-0.02em"
          style={{ transformBox: "fill-box", transformOrigin: "center" }}
          textAnchor="middle"
          x="160"
          y="270"
        >
          {label}
        </text>
      </g>
      <path
        d="M46 52v50c0 20 51 34 114 34s114-14 114-34V52z"
        fill="url(#jar-lid)"
      />
      <path
        d="M58 74v44M78 84v43M100 90v42M124 94v41M148 96v41M172 96v41M196 94v41M220 90v42M242 84v43M262 74v44"
        stroke="#7d3219"
        strokeLinecap="round"
        strokeOpacity="0.55"
        strokeWidth="4"
      />
      <ellipse cx="160" cy="52" fill="#d9744d" rx="114" ry="34" />
    </svg>
  );
}

export function Product({
  children,
  locale,
  product,
}: {
  children: ReactNode;
  locale: SiteLocale;
  product: Content["product"];
}) {
  const [code, setCode] = useState<string>(locale.toUpperCase());
  const shown = LABELS.find((entry) => entry.code === code) ?? LABELS[0];
  const price = new Intl.NumberFormat(locale, {
    currency: "EUR",
    style: "currency",
  });
  return (
    <div className="grid items-center gap-10 md:grid-cols-2 lg:gap-16">
      <div>
        {children}
        <div className="bg-night text-paper mt-10 rounded-3xl p-5 shadow-[0_24px_60px_rgb(43_36_31/0.25)] sm:p-8">
          <fieldset className="flex gap-1.5">
            <legend className="text-soft mb-3 text-sm font-semibold">
              {product.languages}
            </legend>
            {LABELS.map((entry) => (
              <button
                aria-pressed={entry.code === code}
                className="bg-field aria-pressed:bg-saffron aria-pressed:text-ink h-11 min-w-14 rounded-full px-4 font-bold transition-colors"
                key={entry.code}
                onClick={() => setCode(entry.code)}
                type="button"
              >
                {entry.code}
              </button>
            ))}
          </fieldset>
          <p
            aria-live="polite"
            className="mt-6 text-[clamp(1.5rem,2.6vw,2.1rem)] font-extrabold tracking-[-0.03em]"
            lang={shown.code.toLowerCase()}
          >
            {shown.name}
          </p>
          <dl className="mt-5">
            {product.variants.map(([name, amount]) => (
              <div
                className="border-line flex items-baseline justify-between border-t py-3.5"
                key={name}
              >
                <dt className="text-soft font-medium">{name}</dt>
                <dd className="text-lg font-bold tabular-nums">
                  {price.format(amount)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      <Jar label={shown.label} />
    </div>
  );
}

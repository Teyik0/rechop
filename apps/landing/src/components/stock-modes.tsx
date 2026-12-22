import { CREAM, INK, OAK, SAFFRON, TERRACOTTA } from "@rechop/ui/iso/geometry";
import { Blocks, Drum } from "@rechop/ui/iso/solids";
import type { CSSProperties, ReactNode } from "react";
import { useState } from "react";

import type { Content, StockMode } from "../content/model";

type Mode = StockMode["id"];
interface Crate {
  at: number;
  label: string;
  scale: number;
}

const VARIANTS = [
  { at: 120, kind: "pouch", scale: 1.7 },
  { at: 290, kind: "jar", scale: 1.7 },
  { at: 460, kind: "pouch", scale: 2.15 },
  { at: 630, kind: "jar", scale: 2.15 },
] as const;
const LINKS: Record<Mode, readonly (readonly [number, number])[]> = {
  variant: [
    [0, 0],
    [1, 1],
    [2, 2],
    [3, 3],
  ],
  packaging: [
    [0, 0],
    [2, 0],
    [1, 2],
    [3, 2],
  ],
  shared: [
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
  ],
  custom: [
    [0, 0],
    [1, 0],
    [2, 0],
    [0, 4],
    [3, 4],
  ],
  untracked: [],
};
const HIDDEN = { label: "", scale: 0 };

const layouts = ({ jars, pouches }: { jars: string; pouches: string }) => {
  const layout: Record<Mode, readonly Crate[]> = {
    variant: [
      { at: 120, scale: 2.5, label: "120" },
      { at: 290, scale: 2.5, label: "60" },
      { at: 460, scale: 2.5, label: "80" },
      { at: 630, scale: 2.5, label: "40" },
      { at: 560, ...HIDDEN },
    ],
    packaging: [
      { at: 205, scale: 3.3, label: pouches },
      { at: 205, ...HIDDEN },
      { at: 545, scale: 3.3, label: jars },
      { at: 545, ...HIDDEN },
      { at: 560, ...HIDDEN },
    ],
    shared: [
      { at: 375, scale: 4.2, label: "400" },
      { at: 375, ...HIDDEN },
      { at: 375, ...HIDDEN },
      { at: 375, ...HIDDEN },
      { at: 560, ...HIDDEN },
    ],
    custom: [
      { at: 240, scale: 3.8, label: "400" },
      { at: 240, ...HIDDEN },
      { at: 240, ...HIDDEN },
      { at: 240, ...HIDDEN },
      { at: 570, scale: 3, label: "Zaatar 318" },
    ],
    untracked: [120, 290, 460, 630, 560].map((at) => ({ at, ...HIDDEN })),
  };
  return layout;
};

function Variant({ kind }: { kind: "jar" | "pouch" }) {
  if (kind === "jar") {
    return (
      <>
        <Drum
          at={{ x: 0, y: 0, z: 0 }}
          color={SAFFRON}
          height={0.62}
          radius={0.38}
        />
        <Drum
          at={{ x: 0, y: 0.14, z: 0 }}
          color={CREAM}
          height={0.3}
          radius={0.385}
        />
        <Drum
          at={{ x: 0, y: 0.44, z: 0 }}
          color={SAFFRON}
          height={0.18}
          radius={0.38}
        />
        <Drum
          at={{ x: 0, y: 0.62, z: 0 }}
          color={TERRACOTTA}
          height={0.2}
          radius={0.33}
        />
      </>
    );
  }
  const layer = (y: number, height: number) => [
    { x: 0, y, z: 0, width: 0.66, height, depth: 0.26 },
  ];
  return (
    <>
      <Blocks blocks={layer(0, 0.8)} color={SAFFRON} />
      <Blocks blocks={layer(0.2, 0.3)} color={CREAM} />
      <Blocks blocks={layer(0.74, 0.1)} color={INK} />
    </>
  );
}

function CrateShape({ accent }: { accent: boolean }) {
  return (
    <>
      <Blocks
        blocks={[{ x: 0, y: 0, z: 0, width: 1, height: 0.7, depth: 1 }]}
        color={accent ? TERRACOTTA : OAK}
      />
      <Blocks
        blocks={[
          { x: 0, y: 0.5, z: 0, width: 1.01, height: 0.08, depth: 1.01 },
        ]}
        color={accent ? "#e9b08f" : INK}
      />
      <Blocks
        blocks={[{ x: 0, y: 0.58, z: 0, width: 1, height: 0.125, depth: 1 }]}
        color={accent ? TERRACOTTA : OAK}
      />
    </>
  );
}

const placed = (crate: Crate): CSSProperties => ({
  transform: `translate(${crate.at}px, 372px) scale(${crate.scale / 2.5})`,
});

function Tally({ accent, crate }: { accent: boolean; crate: Crate }) {
  const width = crate.label.length * 13 + 32;
  return (
    <g transform={`translate(${crate.at} ${392 + crate.scale * 14})`}>
      <g className="pops" style={{ "--at": "0.18s" } as CSSProperties}>
        <rect
          fill={accent ? "#a9492a" : "#1f1915"}
          height="40"
          rx="20"
          width={width}
          x={-width / 2}
          y="-20"
        />
        <text
          dominantBaseline="central"
          fill="#fbf9f4"
          fontSize="22"
          fontWeight="700"
          textAnchor="middle"
        >
          {crate.label}
        </text>
      </g>
    </g>
  );
}

export function StockModes({
  children,
  stock,
}: {
  children: ReactNode;
  stock: Content["stock"];
}) {
  const [active, setActive] = useState<Mode>("variant");
  const crates = layouts(stock.crates)[active];
  return (
    <div className="grid items-center gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      {children}
      <ul className="-mx-3 lg:col-start-1 lg:-mr-0 lg:-ml-5">
        {stock.modes.map(({ id, name, text }) => (
          <li key={id}>
            <button
              aria-pressed={id === active}
              className="group aria-pressed:bg-night w-full rounded-3xl px-3 py-2 text-left transition-colors duration-300 aria-pressed:px-5 aria-pressed:py-4 lg:px-5"
              onClick={() => setActive(id)}
              type="button"
            >
              <span className="text-ink/60 group-hover:text-ink group-aria-pressed:text-saffron block text-[clamp(1.6rem,3vw,2.5rem)] leading-tight font-extrabold tracking-[-0.035em] transition-colors">
                {name}
              </span>
              <span className="ease-settle grid grid-rows-[0fr] transition-[grid-template-rows] duration-500 group-aria-pressed:grid-rows-[1fr]">
                <span className="text-paper overflow-hidden text-lg">
                  {text}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <svg
        aria-hidden="true"
        className="scene h-auto w-full overflow-visible max-lg:row-start-2 lg:col-start-2 lg:row-span-2 lg:row-start-1"
        viewBox="20 10 710 470"
      >
        {crates.map((crate, index) => (
          <g
            className="slides"
            key={["first", "second", "third", "fourth", "other"][index]}
            style={placed(crate)}
          >
            <g transform="scale(2.5)">
              <CrateShape accent={index === 4} />
            </g>
          </g>
        ))}
        <g key={active}>
          {LINKS[active].map(([variant, crate]) => {
            const from = VARIANTS[variant]?.at ?? 0;
            const target = crates[crate];
            const to = target?.at ?? 0;
            const top = 372 - (target?.scale ?? 0) * 23;
            return (
              <path
                className="draws"
                d={`M${from} 168C${from} 235 ${to} 215 ${to} ${top}`}
                fill="none"
                key={`${variant}-${crate}`}
                pathLength="1"
                stroke={crate === 4 ? TERRACOTTA : INK}
                strokeLinecap="round"
                strokeWidth="6"
              />
            );
          })}
          {crates.map((crate, index) =>
            crate.label ? (
              <Tally
                accent={index === 4}
                crate={crate}
                key={`${crate.at}-${crate.label}`}
              />
            ) : null,
          )}
          {active === "untracked"
            ? VARIANTS.map(({ at }) => (
                <g key={at} transform={`translate(${at} 236)`}>
                  <g className="pops">
                    <rect
                      fill="#1f1915"
                      height="52"
                      rx="26"
                      width="84"
                      x="-42"
                      y="-26"
                    />
                    <path
                      d="M0 0C-7-10-22-10-22 0S-7 10 0 0 22-10 22 0 7 10 0 0Z"
                      fill="none"
                      stroke={SAFFRON}
                      strokeWidth="5"
                    />
                  </g>
                </g>
              ))
            : null}
        </g>
        {VARIANTS.map(({ at, kind, scale }) => (
          <g key={at} transform={`translate(${at} 138) scale(${scale})`}>
            <Variant kind={kind} />
          </g>
        ))}
      </svg>
    </div>
  );
}

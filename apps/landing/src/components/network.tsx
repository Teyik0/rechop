import type { Point } from "@rechop/ui/iso/geometry";
import { project, SAFFRON, translate } from "@rechop/ui/iso/geometry";
import type { Assortment } from "@rechop/ui/iso/goods";
import { Plot, Shop } from "@rechop/ui/iso/shop";
import { Blocks } from "@rechop/ui/iso/solids";
import { Truck, Warehouse } from "@rechop/ui/iso/warehouse";
import type { CSSProperties } from "react";
import { useState } from "react";

import type { Content } from "../content/model";
import { SIGN_UP_URL } from "../lib/site";
import { buttonStyles } from "./buttons";

interface Site extends Point {
  assortment: Assortment;
  name: string;
  opensAt: number;
  stock?: number;
}

const SITES: Site[] = [
  {
    name: "Lyon",
    x: -7.5,
    y: 0,
    z: 0,
    assortment: "clothes",
    opensAt: 0,
    stock: 80,
  },
  {
    name: "Paris",
    x: 0,
    y: 0,
    z: -7.5,
    assortment: "mugs",
    opensAt: 0,
    stock: 40,
  },
  { name: "Nice", x: 0, y: 0, z: 0, assortment: "jars", opensAt: 0 },
  { name: "Pro", x: 0, y: 0, z: 7.5, assortment: "boxes", opensAt: 1 },
  { name: "Outlet", x: 7.5, y: 0, z: 0, assortment: "mixed", opensAt: 2 },
];
const HUB = { x: -7.5, y: 0, z: -7.5 };
const DROP_DELAYS: Record<string, number> = {
  Nice: 0.15,
  Lyon: 0.5,
  Paris: 0.75,
};

const street = (from: Point, to: Point) => {
  const alongX = from.z === to.z;
  const length = alongX ? Math.abs(to.x - from.x) : Math.abs(to.z - from.z);
  return {
    x: (from.x + to.x) / 2,
    y: -0.18,
    z: (from.z + to.z) / 2,
    width: alongX ? length : 0.72,
    height: 0.08,
    depth: alongX ? 0.72 : length,
  };
};

const ROADS = [
  { from: { x: -2.05, y: 0, z: 0 }, to: { x: -5.45, y: 0, z: 0 }, opensAt: 0 },
  { from: { x: 0, y: 0, z: -2.05 }, to: { x: 0, y: 0, z: -5.45 }, opensAt: 0 },
  { from: { x: 0, y: 0, z: 2.05 }, to: { x: 0, y: 0, z: 5.45 }, opensAt: 1 },
  { from: { x: 2.05, y: 0, z: 0 }, to: { x: 5.45, y: 0, z: 0 }, opensAt: 2 },
  {
    from: { x: -7.5, y: 0, z: -4.5 },
    to: { x: -7.5, y: 0, z: -2.05 },
    opensAt: 3,
  },
  {
    from: { x: -4.5, y: 0, z: -7.5 },
    to: { x: -2.05, y: 0, z: -7.5 },
    opensAt: 3,
  },
];

const after = (seconds: number) => ({ "--at": `${seconds}s` }) as CSSProperties;

const journey = (from: Point, to: Point, at: number) => {
  const [start, end] = [project(from), project(to)];
  return {
    "--at": `${at}s`,
    "--to-x": `${end.left - start.left}px`,
    "--to-y": `${end.top - start.top}px`,
  } as CSSProperties;
};

const line = (from: Point, to: Point) => {
  const [start, end] = [project(from), project(to)];
  return `M${start.left} ${start.top + 3}L${end.left} ${end.top + 3}`;
};

function Road({ from, to }: { from: Point; to: Point }) {
  return (
    <>
      <Blocks blocks={[street(from, to)]} color="#4a3d33" />
      <path
        className="flows"
        d={line(from, to)}
        fill="none"
        stroke={SAFFRON}
        strokeLinecap="round"
        strokeWidth="3.4"
      />
    </>
  );
}

function StockPill({
  accent = false,
  at,
  text,
}: {
  accent?: boolean;
  at: Point;
  text: string;
}) {
  const { left, top } = project(at);
  const width = text.length * 9.4 + 26;
  return (
    <g transform={`translate(${left} ${top})`}>
      <g className="pops" style={after(0.7)}>
        <rect
          fill="#1f1915"
          height="32"
          rx="16"
          width={width}
          x={-width / 2}
          y="-16"
        />
        <text
          dominantBaseline="central"
          fill={accent ? SAFFRON : "#fbf9f4"}
          fontSize="17"
          fontWeight="700"
          textAnchor="middle"
        >
          {text}
        </text>
      </g>
    </g>
  );
}

export function Network({ hero }: { hero: Content["hero"] }) {
  const [opened, setOpened] = useState(0);
  const action = hero.steps[opened];
  const hub = opened >= 3;
  return (
    <div className="relative">
      <svg
        aria-label={hero.network}
        className="scene h-auto w-full overflow-visible"
        role="img"
        viewBox="-345 -400 690 620"
      >
        {ROADS.filter(({ opensAt }) => opened >= opensAt).map(
          ({ from, opensAt, to }) => (
            <g
              className="pops"
              key={`${from.x}/${from.z}`}
              style={after(opensAt === 0 ? 1.35 : 0.45)}
            >
              <Road from={from} to={to} />
            </g>
          ),
        )}
        {hub ? (
          <g transform={translate(HUB)}>
            <g className="lands">
              <Warehouse name="Principal" />
            </g>
          </g>
        ) : null}
        {hub ? (
          <>
            <g transform={translate({ x: -7.5, y: 0, z: -4 })}>
              <g
                className="drives"
                style={journey(
                  { x: -7.5, y: 0, z: -4 },
                  { x: -7.5, y: 0, z: -1.9 },
                  1.1,
                )}
              >
                <Truck heading="z" />
              </g>
            </g>
            <g transform={translate({ x: -4, y: 0, z: -7.5 })}>
              <g
                className="drives"
                style={journey(
                  { x: -4, y: 0, z: -7.5 },
                  { x: -1.9, y: 0, z: -7.5 },
                  2.3,
                )}
              >
                <Truck heading="x" />
              </g>
            </g>
          </>
        ) : null}
        {SITES.map((site) => (
          <g key={site.name} transform={translate(site)}>
            {opened >= site.opensAt ? (
              <g className="lands" style={after(DROP_DELAYS[site.name] ?? 0)}>
                <Shop assortment={site.assortment} name={site.name} />
              </g>
            ) : (
              <g className="pops" style={after(1.6)}>
                <Plot />
              </g>
            )}
          </g>
        ))}
        {hub ? (
          <>
            <StockPill accent at={{ ...HUB, y: 4.1 }} text="Principal 138" />
            {SITES.filter(({ stock }) => stock !== undefined).map((site) => (
              <StockPill
                at={{ ...site, y: 4.2 }}
                key={site.name}
                text={`${site.name} ${site.stock}`}
              />
            ))}
          </>
        ) : null}
      </svg>
      <div className="mt-4 flex justify-center lg:absolute lg:inset-x-0 lg:-bottom-14 lg:mt-0">
        {action ? (
          <button
            className={buttonStyles.dark}
            onClick={() => setOpened(opened + 1)}
            type="button"
          >
            <svg
              aria-hidden="true"
              className="text-saffron size-4"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeWidth="3"
              viewBox="0 0 16 16"
            >
              <path d="M8 2v12M2 8h12" />
            </svg>
            {action}
          </button>
        ) : (
          <a className={buttonStyles.saffron} href={SIGN_UP_URL}>
            {hero.done}
          </a>
        )}
      </div>
    </div>
  );
}

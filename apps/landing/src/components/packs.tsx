import { BASIL, PEPPER } from "@rechop/ui/iso/geometry";
import { Blocks, Drum } from "@rechop/ui/iso/solids";
import type { ReactNode } from "react";
import { useState } from "react";

import type { Content } from "../content/model";

const BASIL_IN_STOCK = 216;
const SPOTS = [
  { x: -0.4, y: 0.06, z: 0.4 },
  { x: 0.4, y: 0.06, z: -0.4 },
  { x: 0.4, y: 0.06, z: 0.4 },
];

function Filler({ color, spot }: { color: string; spot: (typeof SPOTS)[0] }) {
  return (
    <>
      <Drum at={spot} color={color} height={0.62} radius={0.34} />
      <Drum
        at={{ ...spot, y: spot.y + 0.62 }}
        color="#2b241f"
        height={0.16}
        radius={0.3}
      />
    </>
  );
}

function OpenBox({ basil }: { basil: number }) {
  return (
    <svg
      aria-hidden="true"
      className="scene h-auto w-full overflow-visible"
      viewBox="-75 -95 150 145"
    >
      <Blocks
        blocks={[{ x: 0, y: 0, z: 0, width: 2, height: 0.05, depth: 2 }]}
        color="#d9c8ae"
      />
      <Blocks
        blocks={[
          { x: -0.95, y: 0, z: 0, width: 0.1, height: 1, depth: 2 },
          { x: 0, y: 0, z: -0.95, width: 2, height: 1, depth: 0.1 },
        ]}
        color="#efe2cb"
      />
      <Filler color={PEPPER} spot={{ x: -0.4, y: 0.06, z: -0.4 }} />
      {SPOTS.slice(0, basil).map((spot) => (
        <g className="lands" key={`${spot.x}/${spot.z}`}>
          <Filler color={BASIL} spot={spot} />
        </g>
      ))}
      <Blocks
        blocks={[
          { x: 0, y: 0, z: 0.95, width: 2, height: 1, depth: 0.1 },
          { x: 0.95, y: 0, z: 0, width: 0.1, height: 1, depth: 2 },
        ]}
        color="#fbf4e8"
      />
      <Blocks
        blocks={[
          { x: 0, y: 0, z: 0.96, width: 0.36, height: 1, depth: 0.1 },
          { x: 0.96, y: 0, z: 0, width: 0.1, height: 1, depth: 0.36 },
        ]}
        color="#f2b64c"
      />
    </svg>
  );
}

const stepButton =
  "bg-paper/15 hover:bg-paper/25 grid size-12 place-items-center rounded-full text-2xl font-bold transition-colors disabled:opacity-35";

export function Packs({
  children,
  packs,
}: {
  children: ReactNode;
  packs: Content["packs"];
}) {
  const [basil, setBasil] = useState(3);
  return (
    <div className="grid items-center gap-10 md:grid-cols-2 lg:gap-20">
      <div className="mx-auto w-full max-w-xl max-md:order-last max-md:max-w-80">
        <OpenBox basil={basil} />
      </div>
      <div>
        {children}
        <div className="border-paper/25 mt-8 flex items-center justify-between border-b py-4 text-xl font-bold">
          {packs.basil}
          <span className="flex items-center gap-3">
            <button
              aria-label={packs.fewer}
              className={stepButton}
              disabled={basil === 1}
              onClick={() => setBasil(basil - 1)}
              type="button"
            >
              −
            </button>
            <span className="w-6 text-center tabular-nums">{basil}</span>
            <button
              aria-label={packs.more}
              className={stepButton}
              disabled={basil === 3}
              onClick={() => setBasil(basil + 1)}
              type="button"
            >
              +
            </button>
          </span>
        </div>
        <div className="border-paper/25 flex items-center justify-between border-b py-6 text-xl font-bold">
          {packs.zaatar}
          <span className="mr-15 w-6 text-center tabular-nums">1</span>
        </div>
        <p aria-live="polite" className="mt-6 flex items-end gap-4">
          <span className="text-[clamp(5rem,11vw,9.5rem)] leading-[0.85] font-extrabold tracking-[-0.05em] tabular-nums">
            {BASIL_IN_STOCK / basil}
          </span>
          <span className="max-w-44 text-xl leading-tight font-bold">
            {packs.ready}
          </span>
        </p>
      </div>
    </div>
  );
}

import type { Block } from "./geometry";
import {
  CONCRETE,
  CREAM,
  groundShadow,
  INK,
  leftFace,
  OAK,
  rightFace,
  SAFFRON,
  shade,
  TILE,
  topFace,
} from "./geometry";
import type { Assortment } from "./goods";
import { Good } from "./goods";
import { Blocks, Sign } from "./solids";

const HALF = 1.92;
const WALL = 2.5;
const FASCIA = 0.8;
const ROW = 0.72;
const MULLIONS = [-HALF + 0.03, -0.48, 0.48, HALF - 0.03];

const block = (
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  depth: number,
): Block => ({ x, y, z, width, height, depth });

const slats = Array.from({ length: 15 }, (_, index) =>
  block(-HALF + 0.185, 0.15, -1.62 + index * 0.235, 0.05, WALL - 0.3, 0.12),
);
const shelves = [0, 1, 2].map((row) =>
  block(0, 0.08 + row * ROW, -1.45, 3.3, 0.07, 0.52),
);
const uprights = [-1.62, 1.62].map((x) =>
  block(x, 0, -1.45, 0.1, 0.2 + 3 * ROW, 0.5),
);
const slots = Array.from({ length: 12 }, (_, index) => ({
  x: -1.2 + (index % 4) * 0.8,
  y: 0.15 + Math.floor(index / 4) * ROW,
  z: -1.42,
}));
const leftGlass = block(0, 0.08, HALF - 0.03, 3.78, WALL - 0.1, 0.02);
const rightGlass = block(HALF - 0.03, 0.08, 0, 0.02, WALL - 0.1, 3.78);

export function Tile({ size }: { size: number }) {
  return (
    <>
      <path
        d={groundShadow(size / 2, 0.5)}
        fill={INK}
        opacity="0.16"
        transform="translate(0 11)"
      />
      <Blocks blocks={[block(0, -0.36, 0, size, 0.36, size)]} color={TILE} />
      <path
        d={topFace(block(0, 0, 0, size - 0.16, 0, size - 0.16))}
        fill="#4a3d33"
      />
    </>
  );
}

export function Plot() {
  return (
    <>
      <Blocks blocks={[block(0, -0.36, 0, 4, 0.36, 4)]} color="#e6d6bd" />
      <path
        d={topFace(block(0, 0, 0, 3.3, 0, 3.3))}
        fill="none"
        stroke="#a08a70"
        strokeDasharray="9 8"
        strokeLinecap="round"
        strokeWidth="2.6"
      />
      <path
        d={
          topFace(block(0, 0, 0, 1.3, 0, 0.3)) +
          topFace(block(0, 0, 0, 0.3, 0, 1.3))
        }
        fill="#a08a70"
      />
    </>
  );
}

export function Shop({
  assortment,
  name,
}: {
  assortment: Assortment;
  name: string;
}) {
  const nameSize = name.length > 8 ? 0.58 : 0.8;
  return (
    <>
      <path
        d={groundShadow(HALF, 2.6)}
        fill={INK}
        opacity="0.13"
        transform="translate(0 11)"
      />
      <Tile size={4} />
      <path d={topFace(block(0, 0, 0, 3.84, 0.03, 3.84))} fill="#c2b7a7" />
      <Blocks
        blocks={[block(-HALF + 0.08, 0, 0, 0.16, WALL, 3.84)]}
        color={CONCRETE}
      />
      <path d={slats.map(rightFace).join("")} fill={shade(OAK, -0.12)} />
      <path d={slats.map(leftFace).join("")} fill={OAK} />
      <Blocks
        blocks={[block(0, 0, -HALF + 0.08, 3.84, WALL, 0.16)]}
        color={CONCRETE}
      />
      <Blocks
        blocks={[
          block(-HALF + 0.08, WALL, 0, 0.2, 0.06, 3.84),
          block(0, WALL, -HALF + 0.08, 3.84, 0.06, 0.2),
        ]}
        color={CREAM}
      />
      <Blocks blocks={uprights} color="#e2d6c3" />
      {shelves.map((shelf, row) => (
        <g key={shelf.y}>
          <Blocks blocks={[shelf]} color="#e2d6c3" />
          {slots.slice(row * 4, row * 4 + 4).map((slot, column) => (
            <Good
              assortment={assortment}
              at={slot}
              index={row * 4 + column}
              key={slot.x}
            />
          ))}
        </g>
      ))}
      <Blocks blocks={[block(0.3, 0, 0.5, 1.5, 0.55, 0.9)]} color={OAK} />
      <Good assortment={assortment} at={{ x: 0, y: 0.55, z: 0.4 }} index={1} />
      <Good
        assortment={assortment}
        at={{ x: 0.7, y: 0.55, z: 0.55 }}
        index={2}
      />
      <path d={leftFace(leftGlass)} fill="#fff" opacity="0.13" />
      <path d={rightFace(rightGlass)} fill="#fff" opacity="0.07" />
      <Blocks
        blocks={[
          ...MULLIONS.map((x) => block(x, 0, HALF - 0.03, 0.06, WALL, 0.06)),
          ...MULLIONS.map((z) => block(HALF - 0.03, 0, -z, 0.06, WALL, 0.06)),
          block(0, 0, HALF - 0.03, 3.84, 0.1, 0.06),
          block(HALF - 0.03, 0, 0, 0.06, 0.1, 3.84),
        ]}
        color={INK}
      />
      <Blocks
        blocks={[
          block(0.34, 0.75, HALF + 0.02, 0.05, 0.6, 0.05),
          block(HALF + 0.02, 0.75, -0.34, 0.05, 0.6, 0.05),
        ]}
        color={SAFFRON}
      />
      <Blocks
        blocks={[
          block(0, WALL, HALF, 3.98, FASCIA, 0.14),
          block(HALF, WALL, 0, 0.14, FASCIA, 3.98),
        ]}
        color={INK}
      />
      <Blocks
        blocks={[
          block(0, WALL + FASCIA, HALF, 4, 0.05, 0.16),
          block(HALF, WALL + FASCIA, 0, 0.16, 0.05, 4),
        ]}
        color={CREAM}
      />
      <Sign
        at={{ x: 0, y: WALL + FASCIA / 2, z: HALF + 0.07 }}
        color={SAFFRON}
        side="left"
        size={nameSize}
      >
        {name}
      </Sign>
      <Sign
        at={{ x: HALF + 0.07, y: WALL + FASCIA / 2, z: 0 }}
        color={SAFFRON}
        side="right"
        size={nameSize}
      >
        {name}
      </Sign>
    </>
  );
}

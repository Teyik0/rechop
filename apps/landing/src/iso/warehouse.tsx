import type { Block } from "./geometry";
import {
  CREAM,
  groundShadow,
  INK,
  polygon,
  SAFFRON,
  shade,
  TERRACOTTA,
} from "./geometry";
import { Tile } from "./shop";
import { Blocks, Drum, Sign } from "./solids";

const WALLS = "#e9e1d4";
const HALL_TOP = 2.58;
const EAST = 1.6;

const block = (
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  depth: number,
): Block => ({ x, y, z, width, height, depth });

const doors = [-1.7, 0.5].map((x) => block(x, 0, 1.32, 1.3, 1.45, 0.06));
const slits = doors.flatMap(({ x }) =>
  [0.3, 0.6, 0.9, 1.2].map((y) => block(x, y, 1.34, 1.3, 0.03, 0.06)),
);
const crates = [
  block(2.4, 0, 0.6, 0.42, 0.42, 0.42),
  block(2.4, 0, 1.05, 0.42, 0.42, 0.42),
  block(2.2, 0, 1.9, 0.42, 0.42, 0.42),
  block(1.7, 0, 2.4, 0.42, 0.42, 0.42),
  block(2.2, 0, 2.4, 0.42, 0.42, 0.42),
  block(2.2, 0.42, 2.15, 0.42, 0.42, 0.42),
];

function Tooth({ front }: { front: number }) {
  const [west, east, back] = [-2.55, 1.35, front - 1.15];
  const [low, high] = [HALL_TOP, HALL_TOP + 0.6];
  return (
    <>
      <path
        d={polygon([
          { x: west, y: high, z: front },
          { x: east, y: high, z: front },
          { x: east, y: low, z: back },
          { x: west, y: low, z: back },
        ])}
        fill={shade(TERRACOTTA, 0.04)}
      />
      <path
        d={polygon([
          { x: east, y: low, z: front },
          { x: east, y: high, z: front },
          { x: east, y: low, z: back },
        ])}
        fill={shade(TERRACOTTA, -0.28)}
      />
      <path
        d={polygon([
          { x: west, y: low, z: front },
          { x: east, y: low, z: front },
          { x: east, y: high, z: front },
          { x: west, y: high, z: front },
        ])}
        fill={shade(TERRACOTTA, -0.14)}
      />
      <path
        d={polygon([
          { x: west + 0.1, y: low + 0.08, z: front },
          { x: east - 0.1, y: low + 0.08, z: front },
          { x: east - 0.1, y: high - 0.12, z: front },
          { x: west + 0.1, y: high - 0.12, z: front },
        ])}
        fill={INK}
      />
    </>
  );
}

export function Warehouse({ name }: { name: string }) {
  return (
    <>
      <path
        d={groundShadow(2.6, 2.2)}
        fill={INK}
        opacity="0.13"
        transform="translate(0 11)"
      />
      <Tile size={6} />
      <Blocks blocks={[block(-0.6, 0, -0.6, 4.4, 2.4, 3.8)]} color={WALLS} />
      <Blocks blocks={[block(-0.6, 0, -0.6, 4.42, 0.28, 3.82)]} color={INK} />
      <Blocks
        blocks={[block(-0.6, 0.28, -0.6, 4.4, 2.12, 3.8)]}
        color={WALLS}
      />
      <Blocks blocks={[block(-0.6, 2.4, -0.6, 4.44, 0.14, 3.84)]} color={INK} />
      <Blocks
        blocks={[block(-0.6, 2.54, -0.6, 4.44, 0.04, 3.84)]}
        color={CREAM}
      />
      {[-1.25, -0.05, 1.15].map((front) => (
        <Tooth front={front} key={front} />
      ))}
      <Blocks blocks={doors} color={INK} />
      <Blocks blocks={slits} color="#6a5a4c" />
      <Sign
        at={{ x: -0.6, y: 1.92, z: 1.31 }}
        color={INK}
        side="left"
        size={0.5}
      >
        {name}
      </Sign>
      <Blocks
        blocks={[block(EAST, 0.9, -0.6, 0.02, 0.9, 2.2)]}
        color="#cfc5b5"
      />
      {crates.map((crate, index) => (
        <Blocks
          blocks={[crate]}
          color={index % 2 === 0 ? SAFFRON : "#d9a24a"}
          key={`${crate.x}-${crate.y}-${crate.z}`}
        />
      ))}
    </>
  );
}

export function Truck({ heading }: { heading: "x" | "z" }) {
  const along = (
    offset: number,
    y: number,
    length: number,
    height: number,
    width: number,
  ) =>
    heading === "x"
      ? block(offset, y, 0, length, height, width)
      : block(0, y, offset, width, height, length);
  const wheels = [-0.4, 0.4].map((offset) =>
    heading === "x"
      ? { x: offset, y: 0, z: 0.22 }
      : { x: 0.22, y: 0, z: offset },
  );
  return (
    <>
      {wheels.map((at) => (
        <Drum
          at={at}
          color="#1a1512"
          height={0.14}
          key={at.x + at.z}
          radius={0.12}
        />
      ))}
      <Blocks blocks={[along(0, 0.1, 1.3, 0.12, 0.5)]} color={INK} />
      <Blocks blocks={[along(-0.2, 0.22, 0.82, 0.56, 0.52)]} color={CREAM} />
      <Blocks blocks={[along(-0.2, 0.42, 0.83, 0.1, 0.53)]} color={SAFFRON} />
      <Blocks
        blocks={[along(0.43, 0.22, 0.38, 0.42, 0.48)]}
        color={TERRACOTTA}
      />
      <Blocks blocks={[along(0.56, 0.42, 0.13, 0.16, 0.42)]} color={INK} />
    </>
  );
}

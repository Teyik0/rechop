import type { Point } from "./geometry";
import {
  BASIL,
  CREAM,
  INK,
  OAK,
  PEPPER,
  SAFFRON,
  TERRACOTTA,
} from "./geometry";
import { Blocks, Drum } from "./solids";

export type Assortment = "boxes" | "clothes" | "jars" | "mixed" | "mugs";

const PALETTE = [SAFFRON, TERRACOTTA, PEPPER, BASIL];
const MIXED: Assortment[] = ["jars", "mugs", "clothes", "boxes"];

function Jar({ at, color }: { at: Point; color: string }) {
  return (
    <>
      <Drum at={at} color={color} height={0.37} radius={0.24} />
      <Drum
        at={{ ...at, y: at.y + 0.1 }}
        color={CREAM}
        height={0.17}
        radius={0.247}
      />
      <Drum
        at={{ ...at, y: at.y + 0.27 }}
        color={color}
        height={0.1}
        radius={0.24}
      />
      <Drum
        at={{ ...at, y: at.y + 0.37 }}
        color={color === PEPPER ? CREAM : INK}
        height={0.12}
        radius={0.205}
      />
    </>
  );
}

function Mug({ at, color }: { at: Point; color: string }) {
  return (
    <>
      <Drum at={at} color={color} height={0.4} radius={0.2} />
      <Drum
        at={{ ...at, y: at.y + 0.38 }}
        color={PEPPER}
        height={0.02}
        radius={0.16}
      />
    </>
  );
}

function Clothes({ at, color }: { at: Point; color: string }) {
  return [color, CREAM, color].map((layer, index) => (
    <Blocks
      blocks={[
        {
          ...at,
          y: at.y + index * 0.12,
          width: 0.56,
          height: 0.1,
          depth: 0.42,
        },
      ]}
      color={layer}
      key={`${layer}-${index === 2 ? "top" : "pile"}`}
    />
  ));
}

function Parcel({ at, color }: { at: Point; color: string }) {
  return (
    <>
      <Blocks
        blocks={[{ ...at, width: 0.46, height: 0.42, depth: 0.4 }]}
        color={OAK}
      />
      <Blocks
        blocks={[{ ...at, width: 0.12, height: 0.425, depth: 0.405 }]}
        color={color}
      />
    </>
  );
}

const SHAPES = {
  boxes: Parcel,
  clothes: Clothes,
  jars: Jar,
  mugs: Mug,
};

export function Good({
  assortment,
  at,
  index,
}: {
  assortment: Assortment;
  at: Point;
  index: number;
}) {
  const kind =
    assortment === "mixed"
      ? (MIXED[index % MIXED.length] ?? "jars")
      : assortment;
  const Shape = SHAPES[kind === "mixed" ? "jars" : kind];
  const row = Math.floor(index / 4);
  return (
    <Shape at={at} color={PALETTE[(row + index) % PALETTE.length] ?? SAFFRON} />
  );
}

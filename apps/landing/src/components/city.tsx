import type { Assortment } from "@rechop/ui/iso/goods";
import { Shop } from "@rechop/ui/iso/shop";

const KINDS: Assortment[] = ["jars", "mugs", "clothes", "boxes"];
const PLOTS = Array.from({ length: 7 }, (_, row) =>
  Array.from({ length: 8 }, (__, column) => ({
    kind: KINDS[(row + column * 3) % KINDS.length] ?? "jars",
    left: (column - 3.5 - (row % 2) / 2) * 340,
    top: row * 98,
  })),
).flat();

export function City() {
  return (
    <svg
      aria-hidden="true"
      className="block h-auto w-[170%] max-w-none -translate-x-[20.5%] sm:w-full sm:translate-x-0"
      viewBox="-1080 -190 2160 640"
    >
      <defs>
        {KINDS.map((kind) => (
          <g id={`city-${kind}`} key={kind}>
            <Shop assortment={kind} name="Rechop" />
          </g>
        ))}
      </defs>
      {PLOTS.map(({ kind, left, top }) => (
        <use href={`#city-${kind}`} key={`${left}/${top}`} x={left} y={top} />
      ))}
    </svg>
  );
}

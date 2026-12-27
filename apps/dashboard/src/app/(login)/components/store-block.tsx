import type { Point } from "@rechop/ui/iso/geometry";
import { project, SAFFRON, translate } from "@rechop/ui/iso/geometry";
import { Shop } from "@rechop/ui/iso/shop";
import { Blocks } from "@rechop/ui/iso/solids";
import { Warehouse } from "@rechop/ui/iso/warehouse";

import { m } from "../../../paraglide/messages";

const WAREHOUSE = { x: 0, y: 0, z: 0 };
const LEFT = { x: 0, y: 0, z: 7.5 };
const RIGHT = { x: 7.5, y: 0, z: 0 };
const FRONT = { x: 7.5, y: 0, z: 7.5 };
const ROADS = [
  { from: WAREHOUSE, to: LEFT },
  { from: WAREHOUSE, to: RIGHT },
  { from: LEFT, to: FRONT },
  { from: RIGHT, to: FRONT },
];

function Road({ from, to }: { from: Point; to: Point }) {
  const [start, end] = [project(from), project(to)];
  const [width, depth] = [to.x - from.x, to.z - from.z];
  return (
    <>
      <Blocks
        blocks={[
          {
            x: (from.x + to.x) / 2,
            y: -0.18,
            z: (from.z + to.z) / 2,
            width: width || 0.72,
            height: 0.08,
            depth: depth || 0.72,
          },
        ]}
        color="#4a3d33"
      />
      <path
        d={`M${start.left} ${start.top + 3}L${end.left} ${end.top + 3}`}
        stroke={SAFFRON}
        strokeDasharray="7 13"
        strokeLinecap="round"
        strokeWidth="3.4"
      />
    </>
  );
}

export function StoreBlock({ className }: { className: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="-335 -200 670 540">
      {ROADS.map(({ from, to }) => (
        <Road from={from} key={`${from.x}/${from.z}/${to.x}`} to={to} />
      ))}
      <g transform={translate(WAREHOUSE)}>
        <Warehouse name="Stock" />
      </g>
      <g transform={translate(LEFT)}>
        <Shop assortment="clothes" name="Lyon" />
      </g>
      <g transform={translate(RIGHT)}>
        <Shop assortment="mugs" name="Paris" />
      </g>
      <g transform={translate(FRONT)}>
        <Shop assortment="jars" name={m.auth_drawing_store()} />
      </g>
    </svg>
  );
}

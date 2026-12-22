import type { Block, Point } from "./geometry";
import {
  cylinder,
  leftFace,
  project,
  rightFace,
  shade,
  topFace,
  translate,
} from "./geometry";

export function Blocks({ blocks, color }: { blocks: Block[]; color: string }) {
  return (
    <>
      <path d={blocks.map(rightFace).join("")} fill={shade(color, -0.2)} />
      <path d={blocks.map(leftFace).join("")} fill={shade(color, -0.07)} />
      <path d={blocks.map(topFace).join("")} fill={shade(color, 0.06)} />
    </>
  );
}

export function Drum({
  at,
  color,
  height,
  radius,
}: {
  at: Point;
  color: string;
  height: number;
  radius: number;
}) {
  const { rx, ry, side, up } = cylinder(radius, height);
  return (
    <g transform={translate(at)}>
      <path d={side} fill={shade(color, -0.09)} />
      <ellipse cy={-up} fill={shade(color, 0.08)} rx={rx} ry={ry} />
    </g>
  );
}

export function Sign({
  at,
  children,
  color,
  side,
  size,
}: {
  at: Point;
  children: string;
  color: string;
  side: "left" | "right";
  size: number;
}) {
  const { left, top } = project(at);
  const slope = side === "left" ? 0.4082 : -0.4082;
  return (
    <text
      dominantBaseline="central"
      fill={color}
      fontSize={size * 40}
      fontWeight="800"
      letterSpacing="-0.02em"
      textAnchor="middle"
      transform={`matrix(0.7071 ${slope} 0 0.8165 ${left} ${top})`}
    >
      {children}
    </text>
  );
}

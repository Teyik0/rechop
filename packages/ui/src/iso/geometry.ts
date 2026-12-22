const RIGHT = 28.28;
const DOWN = 16.33;
const UP = 32.66;

export const CREAM = "#fbf9f4";
export const INK = "#2b241f";
export const SAFFRON = "#f2b64c";
export const TERRACOTTA = "#c8603a";
export const PEPPER = "#5b4636";
export const BASIL = "#6f8a4f";
export const CONCRETE = "#d8d0c4";
export const OAK = "#c9a77c";
export const TILE = "#3a2f27";

export interface Point {
  x: number;
  y: number;
  z: number;
}

export interface Block extends Point {
  depth: number;
  height: number;
  width: number;
}

const round = (value: number) => Math.round(value * 10) / 10;

export const project = ({ x, y, z }: Point) => ({
  left: round((x - z) * RIGHT),
  top: round((x + z) * DOWN - y * UP),
});

export const translate = (point: Point) => {
  const { left, top } = project(point);
  return `translate(${left} ${top})`;
};

export const polygon = (points: Point[]) =>
  `M${points
    .map((point) => {
      const { left, top } = project(point);
      return `${left} ${top}`;
    })
    .join("L")}Z`;

export const shade = (color: string, amount: number) => {
  const target = amount > 0 ? 255 : 0;
  const strength = Math.abs(amount);
  const channels = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(color.slice(start, start + 2), 16);
    return Math.round(channel + (target - channel) * strength)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
};

export const topFace = ({ x, y, z, width, height, depth }: Block) => {
  const [w, d, up] = [width / 2, depth / 2, y + height];
  return polygon([
    { x: x - w, y: up, z: z - d },
    { x: x + w, y: up, z: z - d },
    { x: x + w, y: up, z: z + d },
    { x: x - w, y: up, z: z + d },
  ]);
};

export const leftFace = ({ x, y, z, width, height, depth }: Block) => {
  const [w, front] = [width / 2, z + depth / 2];
  return polygon([
    { x: x - w, y, z: front },
    { x: x + w, y, z: front },
    { x: x + w, y: y + height, z: front },
    { x: x - w, y: y + height, z: front },
  ]);
};

export const rightFace = ({ x, y, z, width, height, depth }: Block) => {
  const [side, d] = [x + width / 2, depth / 2];
  return polygon([
    { x: side, y, z: z + d },
    { x: side, y, z: z - d },
    { x: side, y: y + height, z: z - d },
    { x: side, y: y + height, z: z + d },
  ]);
};

export const groundShadow = (half: number, height: number) => {
  const [x, z] = [-0.4 * height, -0.75 * height];
  return polygon([
    { x: half, y: 0, z: half },
    { x: half, y: 0, z: -half },
    { x: half + x, y: 0, z: -half + z },
    { x: -half + x, y: 0, z: -half + z },
    { x: -half + x, y: 0, z: half + z },
    { x: -half, y: 0, z: half },
  ]);
};

export const cylinder = (radius: number, height: number) => {
  const rx = round(radius * 40);
  const ry = round(radius * 23.09);
  const up = round(height * UP);
  return {
    rx,
    ry,
    up,
    side: `M${-rx} ${-up}V0A${rx} ${ry} 0 0 0 ${rx} 0V${-up}A${rx} ${ry} 0 0 1 ${-rx} ${-up}Z`,
  };
};

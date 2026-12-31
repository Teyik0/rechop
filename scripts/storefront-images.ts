import { deflateSync } from "node:zlib";

const PUBLIC = `${import.meta.dir}/../apps/storefront/public`;

const CLOUDS = {
  width: 1600,
  height: 1000,
  seed: 4,
  quality: 45,
};
const GRAIN = { size: 128, seed: 1129, mean: 127, spread: 20, quality: 38 };
const FAVICON = {
  sizes: [48, 32, 16],
  background: [0x15, 0x15, 0x15],
  ink: [0xf1, 0xf0, 0xec],
  radius: 8 / 48,
  glyphHeight: 26 / 48,
  samples: 8,
};

const HANKEN_GROTESK_S_600 = {
  bounds: { left: 31.2, bottom: -12.6, right: 532.6, top: 711.4 },
  path: "M295.6 -12.6Q186.2 -12.6 116.4 44.4Q46.6 101.4 31.2 196L144 223.8Q155 157.8 196.7 124.1Q238.4 90.4 299.4 90.4Q333.2 90.4 360 102.6Q386.8 114.8 402.4 137.7Q418 160.6 418 190.4Q418 220.6 401.2 241.2Q384.4 261.8 352.3 278.4Q320.2 295 274 312.6Q210.8 337 166.7 365.2Q122.6 393.4 99.8 431.7Q77 470 77 523Q77 578 104 620.4Q131 662.8 179.8 687.1Q228.6 711.4 293 711.4Q361.8 711.4 415 680Q468.2 648.6 500.4 586L408.4 529.8Q387 568.4 357 588.7Q327 609 289.2 609Q261.6 609 239.7 598.4Q217.8 587.8 205.2 569Q192.6 550.2 192.6 525.4Q192.6 499.4 207.6 479.9Q222.6 460.4 254.2 444Q285.8 427.6 334.6 409.2Q398 385.4 441.8 357.2Q485.6 329 509.1 290.7Q532.6 252.4 532.6 197.4Q532.6 136.4 502.6 89Q472.6 41.6 419.4 14.5Q366.2 -12.6 295.6 -12.6Z",
};

Bun.Image.backend = "bun";

const MODULUS = 2_147_483_647;

const random = (seed: number) => {
  let state = seed % MODULUS || 1;
  return () => {
    state = (state * 48_271) % MODULUS;
    return state / MODULUS;
  };
};

const gaussian = (next: () => number) => () =>
  Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());

const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

function gradientNoise(next: () => number, cells: number) {
  const angles = Array.from(
    { length: (cells + 1) * (cells + 1) },
    () => next() * 2 * Math.PI,
  );
  const dot = (gx: number, gy: number, x: number, y: number) => {
    const angle = angles[gy * (cells + 1) + gx] ?? 0;
    return Math.cos(angle) * (x - gx) + Math.sin(angle) * (y - gy);
  };
  return (x: number, y: number) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const sx = smooth(x - x0);
    const sy = smooth(y - y0);
    const top = dot(x0, y0, x, y) * (1 - sx) + dot(x0 + 1, y0, x, y) * sx;
    const bottom =
      dot(x0, y0 + 1, x, y) * (1 - sx) + dot(x0 + 1, y0 + 1, x, y) * sx;
    return top * (1 - sy) + bottom * sy;
  };
}

function clouds() {
  const { width, height, seed } = CLOUDS;
  const next = random(seed);
  const octaves = [
    { cells: 2, weight: 1 },
    { cells: 4, weight: 0.35 },
    { cells: 8, weight: 0.08 },
  ].map(({ cells, weight }) => ({
    cells,
    weight,
    noise: gradientNoise(next, cells + 1),
  }));
  const values = new Float64Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let value = 0;
      for (const { cells, weight, noise } of octaves) {
        value +=
          weight * noise((x / width) * cells, (y / width) * cells * 1.25);
      }
      values[y * width + x] = value;
    }
  }
  const sorted = Float64Array.from(values).sort();
  const low = sorted[Math.floor(sorted.length * 0.002)] ?? 0;
  const high = sorted[Math.floor(sorted.length * 0.998)] ?? 1;
  const gray = new Uint8Array(width * height);
  for (const [i, value] of values.entries()) {
    const t = Math.min(1, Math.max(0, (value - low) / (high - low)));
    gray[i] = Math.round(1 + 254 * t ** 0.85);
  }
  return gray;
}

function grain() {
  const { size, seed, mean, spread } = GRAIN;
  const normal = gaussian(random(seed));
  return Uint8Array.from({ length: size * size }, () =>
    Math.round(Math.min(255, Math.max(0, mean + spread * normal()))),
  );
}

interface Point {
  x: number;
  y: number;
}

function outline(path: string) {
  const contours: Point[][] = [];
  let contour: Point[] = [];
  let at: Point = { x: 0, y: 0 };
  for (const [, command, operands = ""] of path.matchAll(
    /(?<command>[MLQZ])(?<operands>[^MLQZ]*)/gu,
  )) {
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = operands
      .trim()
      .split(" ")
      .map(Number);
    if (command === "M") {
      contour = [];
      contours.push(contour);
    }
    if (command === "M" || command === "L") {
      at = { x: x1, y: y1 };
      contour.push(at);
    } else if (command === "Q") {
      const from = at;
      contour.push(
        ...Array.from({ length: 16 }, (_, index) => {
          const t = (index + 1) / 16;
          const u = 1 - t;
          return {
            x: u * u * from.x + 2 * u * t * x1 + t * t * x2,
            y: u * u * from.y + 2 * u * t * y1 + t * t * y2,
          };
        }),
      );
      at = { x: x2, y: y2 };
    }
  }
  return contours;
}

function winding(contours: Point[][], x: number, y: number) {
  let total = 0;
  for (const contour of contours) {
    for (const [index, from] of contour.entries()) {
      const to = contour[(index + 1) % contour.length] ?? from;
      if (from.y <= y !== to.y <= y) {
        const crossing =
          from.x + ((y - from.y) / (to.y - from.y)) * (to.x - from.x);
        if (crossing > x) {
          total += to.y > from.y ? 1 : -1;
        }
      }
    }
  }
  return total;
}

function insideRoundedSquare(x: number, y: number, size: number) {
  const radius = FAVICON.radius * size;
  const cx = Math.min(Math.max(x, radius), size - radius);
  const cy = Math.min(Math.max(y, radius), size - radius);
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
}

function favicon(size: number) {
  const { bounds, path } = HANKEN_GROTESK_S_600;
  const contours = outline(path);
  const scale = (FAVICON.glyphHeight * size) / (bounds.top - bounds.bottom);
  const left = (size - (bounds.right - bounds.left) * scale) / 2;
  const top = (size - (bounds.top - bounds.bottom) * scale) / 2;
  const { samples } = FAVICON;
  const offsets = Array.from(
    { length: samples },
    (_, i) => (i + 0.5) / samples,
  );
  const coverage = (px: number, py: number) => {
    let covered = 0;
    let inked = 0;
    for (const dy of offsets) {
      for (const dx of offsets) {
        const x = px + dx;
        const y = py + dy;
        if (insideRoundedSquare(x, y, size)) {
          covered += 1;
          const fontX = (x - left) / scale + bounds.left;
          const fontY = bounds.top - (y - top) / scale;
          inked += winding(contours, fontX, fontY) === 0 ? 0 : 1;
        }
      }
    }
    return { covered, inked };
  };
  const rgba = new Uint8Array(size * size * 4);
  for (let pixel = 0; pixel < size * size; pixel += 1) {
    const { covered, inked } = coverage(pixel % size, Math.floor(pixel / size));
    const ink = covered ? inked / covered : 0;
    const color = FAVICON.background.map((background, channel) =>
      Math.round(background + ((FAVICON.ink[channel] ?? 0) - background) * ink),
    );
    rgba.set([...color, Math.round((255 * covered) / samples ** 2)], pixel * 4);
  }
  return rgba;
}

function png(width: number, height: number, rgba: Uint8Array) {
  const chunk = (type: string, data: Uint8Array) => {
    const body = new Uint8Array(4 + data.length);
    body.set(new TextEncoder().encode(type));
    body.set(data, 4);
    const framed = new Uint8Array(12 + data.length);
    const view = new DataView(framed.buffer);
    view.setUint32(0, data.length);
    framed.set(body, 4);
    view.setUint32(8 + data.length, Bun.hash.crc32(body));
    return framed;
  };
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    rows.set(
      rgba.subarray(y * width * 4, (y + 1) * width * 4),
      y * (1 + width * 4) + 1,
    );
  }
  return Buffer.concat([
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", new Uint8Array()),
  ]);
}

const opaque = (gray: Uint8Array) => {
  const rgba = new Uint8Array(gray.length * 4);
  for (const [i, value] of gray.entries()) {
    rgba.set([value, value, value, 255], i * 4);
  }
  return rgba;
};

function ico(images: { size: number; png: Uint8Array }[]) {
  const directory = new Uint8Array(6 + images.length * 16);
  const view = new DataView(directory.buffer);
  view.setUint16(2, 1, true);
  view.setUint16(4, images.length, true);
  let offset = directory.length;
  for (const [index, { size, png: data }] of images.entries()) {
    const entry = 6 + index * 16;
    view.setUint8(entry, size % 256);
    view.setUint8(entry + 1, size % 256);
    view.setUint16(entry + 4, 1, true);
    view.setUint16(entry + 6, 32, true);
    view.setUint32(entry + 8, data.length, true);
    view.setUint32(entry + 12, offset, true);
    offset += data.length;
  }
  return Buffer.concat([directory, ...images.map(({ png: data }) => data)]);
}

const webp = (
  path: string,
  {
    width,
    height,
    gray,
    quality,
  }: {
    width: number;
    height: number;
    gray: Uint8Array;
    quality: number;
  },
) =>
  new Bun.Image(png(width, height, opaque(gray)))
    .webp({ quality })
    .write(`${PUBLIC}/${path}`);

const written = await Promise.all([
  webp("img/clouds.webp", { ...CLOUDS, gray: clouds() }),
  webp("img/grain.webp", {
    width: GRAIN.size,
    height: GRAIN.size,
    gray: grain(),
    quality: GRAIN.quality,
  }),
  Bun.write(
    `${PUBLIC}/favicon.ico`,
    ico(
      FAVICON.sizes.map((size) => ({
        size,
        png: png(size, size, favicon(size)),
      })),
    ),
  ),
]);
console.info(
  `clouds.webp ${written[0]} B, grain.webp ${written[1]} B, favicon.ico ${written[2]} B`,
);

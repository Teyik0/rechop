import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import {
  getDocument,
  GlobalWorkerOptions,
  OPS,
  PasswordException,
  Util,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import worker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs" with { type: "file" };
import jbig2 from "pdfjs-dist/wasm/jbig2.wasm" with { type: "file" };
import openjpeg from "pdfjs-dist/wasm/openjpeg.wasm" with { type: "file" };
import qcms from "pdfjs-dist/wasm/qcms_bg.wasm" with { type: "file" };

GlobalWorkerOptions.workerSrc = worker;

const DECODERS = new Map([
  ["jbig2.wasm", jbig2],
  ["openjpeg.wasm", openjpeg],
  ["qcms_bg.wasm", qcms],
]);

const decoder = async ({ filename }: { filename: string }) => {
  const address = DECODERS.get(filename);
  if (!address) {
    throw new Error(`${filename} is not served`);
  }
  const response = await fetch(address);
  if (!response.ok) {
    throw new Error(`${filename} answered ${response.status}`);
  }
  return new Uint8Array(await response.arrayBuffer());
};

class Decoders {
  fetch = decoder;
}

const READABLE = /[\p{L}\p{N}]/gu;
const MIN_READABLE = 30;
const SAME_LINE = 0.5;
const SAME_WORD = 0.15;
const SAME_CELL = 1;
const SCAN_SIDE = 1600;
const LOGO_SHARE = 0.1;
const DRAWN_TEXT_PATHS = 50;
const IMAGES = new Set([
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintImageMaskXObject,
]);
const SMALL_IMAGES = new Set([
  OPS.paintImageXObjectRepeat,
  OPS.paintInlineImageXObjectGroup,
  OPS.paintImageMaskXObjectGroup,
  OPS.paintImageMaskXObjectRepeat,
]);

interface Piece {
  end: number;
  size: number;
  text: string;
  x: number;
  y: number;
}

const joined = (line: Piece[]) =>
  line
    .toSorted((a, b) => a.x - b.x)
    .reduce(
      ({ end, text }, piece) => {
        const gap = (piece.x - end) / piece.size;
        const cell = gap > SAME_CELL ? "\t" : " ";
        return {
          end: piece.end,
          text: `${text}${text && gap > SAME_WORD ? cell : ""}${piece.text}`,
        };
      },
      { end: 0, text: "" },
    ).text;

const textOf = async (page: PDFPageProxy) => {
  const { transform } = page.getViewport({ scale: 1 });
  const { items } = await page.getTextContent();
  const pieces = items.flatMap((item): Piece[] => {
    if (!("str" in item && item.str.trim())) {
      return [];
    }
    const [, , c, d, x, y] = Util.transform(transform, item.transform);
    return [
      {
        end: x + item.width,
        size: Math.hypot(c, d) || 1,
        text: item.str,
        x,
        y,
      },
    ];
  });
  const lines: Piece[][] = [];
  for (const piece of pieces.toSorted((a, b) => a.y - b.y)) {
    const line = lines.at(-1);
    const [first] = line ?? [];
    if (line && first && piece.y - first.y < first.size * SAME_LINE) {
      line.push(piece);
    } else {
      lines.push([piece]);
    }
  }
  return lines.map(joined).join("\n");
};

const isReadable = (text: string) =>
  (text.match(READABLE)?.length ?? 0) >= MIN_READABLE;

type Matrix = [number, number, number, number, number, number];

const moved = (matrix: Matrix, operation: number, args: unknown): Matrix => {
  const by = operation === OPS.transform ? args : (args as unknown[])[0];
  return by ? (Util.transform(matrix, by as Matrix) as Matrix) : matrix;
};

const between = (low: number, value: number, high: number) =>
  Math.min(high, Math.max(low, value));

const seenShare = (
  [a, b, c, d, x, y]: Matrix,
  [left = 0, bottom = 0, right = 0, top = 0]: number[],
) => {
  const xs = [x, x + a, x + c, x + a + c].map((at) => between(left, at, right));
  const ys = [y, y + b, y + d, y + b + d].map((at) => between(bottom, at, top));
  return (
    ((Math.max(...xs) - Math.min(...xs)) *
      (Math.max(...ys) - Math.min(...ys))) /
    ((right - left) * (top - bottom))
  );
};

const drawnOn = async (page: PDFPageProxy) => {
  const { argsArray, fnArray } = await page.getOperatorList();
  const saved: Matrix[] = [];
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  let images = 0;
  let paths = 0;
  let share = 0;
  for (const [index, operation] of fnArray.entries()) {
    if (operation === OPS.save || operation === OPS.paintFormXObjectBegin) {
      saved.push(matrix);
    }
    if (
      operation === OPS.transform ||
      operation === OPS.paintFormXObjectBegin
    ) {
      matrix = moved(matrix, operation, argsArray[index]);
    }
    if (operation === OPS.restore || operation === OPS.paintFormXObjectEnd) {
      matrix = saved.pop() ?? matrix;
    }
    if (IMAGES.has(operation)) {
      share += seenShare(matrix, page.view);
    }
    images += IMAGES.has(operation) || SMALL_IMAGES.has(operation) ? 1 : 0;
    paths += operation === OPS.constructPath ? 1 : 0;
  }
  return { images, paths, share };
};

const holdsMore = async (page: PDFPageProxy, text: string) => {
  const { images, paths, share } = await drawnOn(page);
  return (
    share > LOGO_SHARE ||
    (!isReadable(text) && (images > 0 || paths > DRAWN_TEXT_PATHS))
  );
};

const pictureOf = async (page: PDFPageProxy, name: string) => {
  const { height, width } = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({
    scale: SCAN_SIDE / Math.max(height, width),
  });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport }).promise;
  const { promise, resolve } = Promise.withResolvers<Blob | null>();
  canvas.toBlob(resolve, "image/png");
  const picture = await promise;
  if (!picture) {
    throw new Error("This browser cannot draw a page");
  }
  return new File([picture], `${name}.png`, { type: picture.type });
};

export type PdfContent =
  | { pages: number; type: "long" }
  | { pictures: File[]; type: "scan" }
  | { text: string; type: "text"; unread: number[] }
  | { type: "heavy" }
  | { type: "locked" };

const contentOf = async (
  document: PDFDocumentProxy,
  name: string,
  { maxBytes, maxPictures }: { maxBytes: number; maxPictures: number },
): Promise<PdfContent> => {
  const numbers = Array.from(
    { length: document.numPages },
    (_, index) => index + 1,
  );
  const texts: string[] = [];
  const unread: number[] = [];
  let bytes = 0;
  let readable = false;
  for (const number of numbers) {
    // biome-ignore lint/performance/noAwaitInLoops: a long PDF stops at the first page over the limit
    const page = await document.getPage(number);
    const text = await textOf(page);
    const pictured = await holdsMore(page, text);
    page.cleanup();
    readable ||= isReadable(text) || (Boolean(text) && !pictured);
    if (pictured) {
      unread.push(number);
    }
    const shown = `[page ${number}${pictured ? ", with an image the assistant does not see" : ""}]\n${text}`;
    texts.push(shown);
    bytes += new TextEncoder().encode(shown).length;
    if (bytes > maxBytes) {
      return { type: "heavy" };
    }
  }
  if (readable) {
    return { text: texts.join("\n\n"), type: "text", unread };
  }
  if (numbers.length > maxPictures) {
    return { pages: numbers.length, type: "long" };
  }
  const pictures: File[] = [];
  for (const number of numbers) {
    // biome-ignore lint/performance/noAwaitInLoops: one page at a time, each one holds a whole canvas
    pictures.push(await pictureOf(await document.getPage(number), name));
  }
  return { pictures, type: "scan" };
};

export async function pdfContent(
  file: File,
  limits: { maxBytes: number; maxPictures: number },
): Promise<PdfContent> {
  const task = getDocument({
    BinaryDataFactory: Decoders,
    data: await file.arrayBuffer(),
    useWorkerFetch: false,
  });
  try {
    return await contentOf(await task.promise, file.name, limits);
  } catch (error) {
    if (error instanceof PasswordException) {
      return { type: "locked" };
    }
    throw error;
  } finally {
    await task.destroy();
  }
}

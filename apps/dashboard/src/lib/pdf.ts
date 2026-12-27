import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import {
  getDocument,
  GlobalWorkerOptions,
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
  for (const number of numbers) {
    // biome-ignore lint/performance/noAwaitInLoops: a long PDF stops at the first page over the limit
    const text = await textOf(await document.getPage(number));
    const readable = isReadable(text);
    if (!readable) {
      unread.push(number);
    }
    const page = `[page ${number}${readable ? "" : ", without text: an image the assistant does not see"}]\n${text}`;
    texts.push(page);
    bytes += new TextEncoder().encode(page).length;
    if (bytes > maxBytes) {
      return { type: "heavy" };
    }
  }
  if (unread.length < numbers.length) {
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

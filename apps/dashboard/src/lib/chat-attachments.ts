import {
  MAX_CHAT_FILES_BYTES,
  MAX_FILE_BYTES,
  MAX_MESSAGE_PHOTOS,
} from "@rechop/server/modules/mcp/constants";
import { createIsomorphicFn } from "@teyik0/furin";

import { m } from "../paraglide/messages";
import type { ChatFile } from "./chat-files";
import { decoded, textBytes, textFile } from "./chat-files";
import type { ChatPhoto } from "./chat-photos";
import { attachable } from "./chat-photos";
import { formatBytes } from "./format";

const MAX_PDF_BYTES = 20_000_000;
const MAX_CSV_BYTES = MAX_FILE_BYTES * 2;
const SCAN_SIDE = 1600;
const CSV = /\.csv$/iu;
const PDF = /\.pdf$/iu;

const loadPdf = createIsomorphicFn().client(() => import("./pdf"));

export const kindOf = ({ name, type }: File) => {
  if (type.startsWith("image/")) {
    return "photo";
  }
  if (type === "application/pdf" || PDF.test(name)) {
    return "pdf";
  }
  return type === "text/csv" || CSV.test(name) ? "csv" : null;
};

interface Read {
  files?: ChatFile[];
  photos?: ChatPhoto[];
  problem?: string;
}

const tooHeavy = (name: string) =>
  m.chat_file_too_heavy({ max: formatBytes(MAX_FILE_BYTES), name });

const kept = (file: ChatFile): Read =>
  textBytes([file]) > MAX_FILE_BYTES
    ? { problem: tooHeavy(file.name) }
    : { files: [file] };

const readCsv = async (file: File): Promise<Read> => {
  if (file.size > MAX_CSV_BYTES) {
    return { problem: tooHeavy(file.name) };
  }
  const text = decoded(new Uint8Array(await file.arrayBuffer()));
  return text.trim() && !text.includes("\0")
    ? kept(await textFile(file, text, "text/csv"))
    : { problem: m.chat_file_unread({ name: file.name }) };
};

const readPdf = async (file: File, room: number): Promise<Read> => {
  const { name } = file;
  if (file.size > MAX_PDF_BYTES) {
    return {
      problem: m.chat_pdf_too_heavy({ max: formatBytes(MAX_PDF_BYTES), name }),
    };
  }
  const pdf = await loadPdf();
  if (!pdf) {
    throw new Error("Only a browser reads a PDF");
  }
  const content = await pdf.pdfContent(file, {
    maxBytes: MAX_FILE_BYTES,
    maxPictures: room,
  });
  if (content.type === "locked") {
    return { problem: m.chat_pdf_locked({ name }) };
  }
  if (content.type === "heavy") {
    return { problem: tooHeavy(name) };
  }
  if (content.type === "long") {
    return {
      problem:
        room < MAX_MESSAGE_PHOTOS
          ? m.chat_pdf_scan_no_room({ count: content.pages, name, room })
          : m.chat_pdf_scan_long({
              count: content.pages,
              max: MAX_MESSAGE_PHOTOS,
              name,
            }),
    };
  }
  if (content.type === "scan") {
    return {
      photos: await Promise.all(
        content.pictures.map((picture) => attachable(picture, SCAN_SIDE)),
      ),
    };
  }
  const read = kept(await textFile(file, content.text, "text/plain"));
  return content.unread.length > 0 && !read.problem
    ? {
        ...read,
        problem: m.chat_pdf_pages_unread({
          count: content.unread.length,
          name,
          pages: content.unread.join(", "),
        }),
      }
    : read;
};

const readOne = async (file: File, room: number): Promise<Read> => {
  const kind = kindOf(file);
  try {
    if (kind === "photo") {
      return { photos: [await attachable(file)] };
    }
    return kind === "csv" ? await readCsv(file) : await readPdf(file, room);
  } catch (error) {
    console.warn("This file could not be read", error);
    const unread = kind === "photo" ? m.chat_photos_unread : m.chat_file_unread;
    return { problem: unread({ name: file.name, names: file.name }) };
  }
};

export async function readAll(
  picked: File[],
  room: { bytes: number; photos: number },
) {
  const files: ChatFile[] = [];
  const photos: ChatPhoto[] = [];
  const problems: string[] = [];
  let { bytes: bytesLeft, photos: photosLeft } = room;
  for (const file of picked) {
    // biome-ignore lint/performance/noAwaitInLoops: each file takes its room from what the ones before it left
    const read = await readOne(file, photosLeft);
    const bytes = textBytes(read.files ?? []);
    if (bytes > bytesLeft) {
      problems.push(
        m.chat_files_full({
          max: formatBytes(MAX_CHAT_FILES_BYTES),
          name: file.name,
        }),
      );
      continue;
    }
    bytesLeft -= bytes;
    files.push(...(read.files ?? []));
    photos.push(...(read.photos ?? []));
    problems.push(...(read.problem ? [read.problem] : []));
    if (kindOf(file) === "pdf") {
      photosLeft -= read.photos?.length ?? 0;
    }
  }
  return { files, photos, problem: problems.join(" ") || undefined };
}

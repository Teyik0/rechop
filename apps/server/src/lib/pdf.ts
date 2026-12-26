import bold from "dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf" with { type: "file" };
import regular from "dejavu-fonts-ttf/ttf/DejaVuSans.ttf" with { type: "file" };
import PDFDocument from "pdfkit";

const MARGIN = 56;
const INK = "#1a1a1a";
const MUTED = "#5c5c5c";

export interface PdfBlock {
  kind: "field" | "heading" | "paragraph";
  text: string;
}

export interface Pdf {
  blocks: PdfBlock[];
  createdAt: Date;
  language: string;
  link?: { label: string; url: string };
  subtitle: string;
  title: string;
}

const fontOf = async (path: string) =>
  Buffer.from(await Bun.file(path).arrayBuffer());

function write(doc: PDFKit.PDFDocument, { kind, text }: PdfBlock) {
  if (kind === "heading") {
    doc.moveDown(0.6).font("bold").fontSize(12).text(text);
    doc.moveDown(0.4);
    return;
  }
  doc.font("regular").fontSize(10).text(text, { lineGap: 2 });
  if (kind === "field") {
    const y = doc.y + 22;
    doc
      .moveTo(MARGIN, y)
      .lineTo(doc.page.width - MARGIN, y)
      .lineWidth(0.5)
      .strokeColor(MUTED)
      .stroke();
    doc.y = y + 6;
  }
  doc.moveDown(0.7);
}

export async function renderPdf({
  blocks,
  createdAt,
  language,
  link,
  subtitle,
  title,
}: Pdf) {
  const doc = new PDFDocument({
    size: "A4",
    margin: MARGIN,
    font: "",
    lang: language,
    info: { Title: title, Subject: subtitle, CreationDate: createdAt },
  });
  const chunks: Buffer[] = [];
  const done = Promise.withResolvers<Buffer>();
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  doc.on("end", () => done.resolve(Buffer.concat(chunks)));
  doc.on("error", done.reject);
  const [plain, strong] = await Promise.all([fontOf(regular), fontOf(bold)]);
  doc.registerFont("regular", plain).registerFont("bold", strong);
  doc.fillColor(INK).font("bold").fontSize(18).text(title);
  doc.moveDown(0.3).font("regular").fontSize(9);
  doc.fillColor(MUTED).text(subtitle);
  if (link) {
    doc.moveDown(0.3).text(`${link.label} `, { continued: true });
    doc.text(link.url, { link: link.url, underline: true });
  }
  doc.fillColor(INK).moveDown(1.2);
  for (const block of blocks) {
    write(doc, block);
  }
  doc.end();
  return await done.promise;
}

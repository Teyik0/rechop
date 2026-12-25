const HEADING = "## ";
const BLOCK_END = /\n\s*\n|\n(?=## )/u;

export interface LegalBlock {
  id: string;
  kind: "heading" | "paragraph";
  text: string;
}

export const legalBlocks = (text: string): LegalBlock[] =>
  text.split(BLOCK_END).flatMap((block, index): LegalBlock[] => {
    const trimmed = block.trim();
    const id = String(index);
    if (!trimmed.startsWith(HEADING)) {
      return trimmed ? [{ id, kind: "paragraph", text: trimmed }] : [];
    }
    const [heading = "", ...lines] = trimmed.split("\n");
    const rest = lines.join("\n").trim();
    return [
      { id, kind: "heading", text: heading.slice(HEADING.length).trim() },
      ...(rest
        ? [{ id: `${id}:text`, kind: "paragraph" as const, text: rest }]
        : []),
    ];
  });

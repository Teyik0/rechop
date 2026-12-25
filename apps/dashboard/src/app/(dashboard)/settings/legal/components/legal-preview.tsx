import { legalBlocks } from "@rechop/server/modules/legal-texts/format";

export function LegalPreview({ text }: { text: string }) {
  return (
    <div className="grid gap-3 rounded-lg border p-4 text-sm/relaxed">
      {legalBlocks(text).map((block) =>
        block.kind === "heading" ? (
          <h3 className="mt-3 font-semibold first:mt-0" key={block.id}>
            {block.text}
          </h3>
        ) : (
          <p className="wrap-anywhere whitespace-pre-line" key={block.id}>
            {block.text}
          </p>
        ),
      )}
    </div>
  );
}

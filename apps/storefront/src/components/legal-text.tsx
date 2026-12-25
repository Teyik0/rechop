import { legalBlocks } from "@rechop/server/modules/legal-texts/format";
import type { publicText } from "@rechop/server/modules/legal-texts/model";

import { formatDate } from "../lib/format";
import { m } from "../paraglide/messages";

export function LegalText({
  text,
  title,
}: {
  text: publicText | null;
  title: string;
}) {
  return (
    <article className="px-gutter mx-auto max-w-3xl pt-40" data-header="ink">
      <h1 className="text-[clamp(36px,5vw,56px)] leading-none font-light tracking-[-0.03em]">
        {title}
      </h1>
      {text ? (
        <>
          <p className="text-mute mt-4 text-[13px]">
            {m.legal_version({
              date: formatDate(text.createdAt),
              version: text.version,
            })}
          </p>
          <div className="mt-10 grid gap-4">
            {legalBlocks(text.text).map((block) =>
              block.kind === "heading" ? (
                <h2
                  className="border-line mt-6 border-t pt-4 text-[17px] font-medium"
                  key={block.id}
                >
                  {block.text}
                </h2>
              ) : (
                <p className="wrap-anywhere whitespace-pre-line" key={block.id}>
                  {block.text}
                </p>
              ),
            )}
          </div>
        </>
      ) : (
        <p className="mt-10">{m.legal_text_missing()}</p>
      )}
    </article>
  );
}

import { formatDate } from "../lib/format";
import type { Legal } from "../lib/rechop";
import { useShop } from "../lib/shop";

const HEADING = "## ";

const BLOCK_BREAK = /\n\s*\n|\n(?=## )/u;

const blocksOf = (text: string) =>
  text
    .split(BLOCK_BREAK)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block, place) => ({ block, id: `block-${place}` }));

export function LegalText({
  text,
  title,
}: {
  text: Legal["terms"];
  title: string;
}) {
  const { locale, texts } = useShop();
  return (
    <article className="mx-auto grid max-w-3xl gap-4">
      <h1 className="text-4xl sm:text-5xl">{title}</h1>
      {text ? (
        <>
          <p className="text-mute text-sm">
            {texts.version(text.version, formatDate(text.createdAt, locale))}
          </p>
          <div className="grid gap-4 leading-relaxed">
            {blocksOf(text.text).map(({ block, id }) => {
              if (!block.startsWith(HEADING)) {
                return (
                  <p
                    className="[overflow-wrap:anywhere] whitespace-pre-line"
                    key={id}
                  >
                    {block}
                  </p>
                );
              }
              const [heading = "", ...rest] = block.split("\n");
              return (
                <div className="grid gap-2" key={id}>
                  <h2 className="border-line mt-4 border-t pt-4 text-xl">
                    {heading.slice(HEADING.length)}
                  </h2>
                  {rest.length ? (
                    <p className="[overflow-wrap:anywhere] whitespace-pre-line">
                      {rest.join("\n").trim()}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <p>{texts.textMissing}</p>
      )}
    </article>
  );
}

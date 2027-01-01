import type { ReactNode } from "react";

const INLINE =
  /\*\*(?<bold>.+?)\*\*|\[(?<label>.+?)\]\((?<href>.+?)\)|⟦(?<unknown>.+?)⟧/gu;
const BLOCK_END = /\n\s*\n/u;

function inline(text: string, missing: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const [whole] = match;
    const { bold, href, label, unknown } = match.groups ?? {};
    nodes.push(text.slice(last, match.index));
    const key = match.index;
    if (bold !== undefined) {
      nodes.push(<strong key={key}>{bold}</strong>);
    } else if (label === undefined) {
      nodes.push(
        <mark className="bg-brick text-paper rounded px-1" key={key}>
          {missing}
          {unknown}
        </mark>,
      );
    } else {
      nodes.push(
        <a
          className="decoration-saffron underline decoration-2 underline-offset-3"
          href={href}
          key={key}
        >
          {label}
        </a>,
      );
    }
    last = match.index + whole.length;
  }
  nodes.push(text.slice(last));
  return nodes;
}

export function InlineText({
  missing,
  text,
}: {
  missing: string;
  text: string;
}) {
  return inline(text, missing);
}

const cellsOf = (row: string) =>
  row
    .split("|")
    .slice(1, -1)
    .map((cell, column) => ({
      column: `${column}:${cell}`,
      content: cell.trim(),
    }));

export function LegalBlocks({
  missing,
  text,
}: {
  missing: string;
  text: string;
}) {
  return text.split(BLOCK_END).map((block, index) => {
    const key = String(index);
    const lines = block.trim().split("\n");
    const [first = ""] = lines;
    if (first.startsWith("## ")) {
      return (
        <h2
          className="mt-12 mb-4 text-3xl leading-tight font-extrabold tracking-[-0.03em]"
          key={key}
        >
          {first.slice(3)}
        </h2>
      );
    }
    if (first.startsWith("- ")) {
      return (
        <ul className="my-4 grid list-disc gap-2 pl-6" key={key}>
          {lines.map((line) => (
            <li key={line}>{inline(line.slice(2), missing)}</li>
          ))}
        </ul>
      );
    }
    if (first.startsWith("|")) {
      const [head = "", , ...rows] = lines;
      const labels = cellsOf(head).map(({ content }) => content);
      return (
        <div className="my-6 sm:overflow-x-auto" key={key}>
          <table className="w-full border-collapse text-left max-sm:block sm:min-w-[36rem]">
            <thead className="max-sm:hidden">
              <tr>
                {labels.map((label) => (
                  <th
                    className="border-ink/20 border-b-2 py-2 pr-4 font-bold"
                    key={label}
                  >
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="max-sm:block">
              {rows.map((row) => (
                <tr
                  className="border-ink/15 border-b align-top max-sm:block max-sm:py-3"
                  key={row}
                >
                  {cellsOf(row).map(({ column, content }, place) => (
                    <td
                      className="py-2 pr-4 max-sm:block max-sm:py-1 max-sm:pr-0 max-sm:before:block max-sm:before:text-sm max-sm:before:font-bold max-sm:before:content-[attr(data-label)]"
                      data-label={labels[place]}
                      key={column}
                    >
                      {inline(content, missing)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    return (
      <p className="my-4" key={key}>
        {inline(lines.join(" "), missing)}
      </p>
    );
  });
}

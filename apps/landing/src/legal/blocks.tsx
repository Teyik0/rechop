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
      return (
        <div className="my-6 overflow-x-auto" key={key}>
          <table className="w-full min-w-[36rem] border-collapse text-left">
            <thead>
              <tr>
                {cellsOf(head).map(({ column, content }) => (
                  <th
                    className="border-ink/20 border-b-2 py-2 pr-4 font-bold"
                    key={column}
                  >
                    {content}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr className="border-ink/15 border-b align-top" key={row}>
                  {cellsOf(row).map(({ column, content }) => (
                    <td className="py-2 pr-4" key={column}>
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

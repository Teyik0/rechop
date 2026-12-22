import type { CSSProperties } from "react";

import type { Title as TitleText } from "../content/model";

const word = (index: number) => ({ "--word": index }) as CSSProperties;

const wordsOf = (text: string, from: number) =>
  text.split(" ").map((part, index) => ({ part, position: from + index }));

function Words({ from, text }: { from: number; text: string }) {
  return wordsOf(text, from).map(({ part, position }) => (
    <span key={position}>
      <span className="rise">
        <span style={word(position)}>{part}</span>
      </span>{" "}
    </span>
  ));
}

export function Title({
  accent = "text-terracotta",
  as: Heading = "h2",
  className = "text-title rise-in-view",
  text: [first, second],
}: {
  accent?: string;
  as?: "h1" | "h2";
  className?: string;
  text: TitleText;
}) {
  return (
    <Heading className={`font-extrabold text-balance ${className}`}>
      <span className="block">
        <Words from={0} text={first} />
      </span>
      <span className={`block ${accent}`}>
        <Words from={first.split(" ").length} text={second} />
      </span>
    </Heading>
  );
}

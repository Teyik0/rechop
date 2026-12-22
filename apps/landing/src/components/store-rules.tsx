import type { Assortment } from "@rechop/ui/iso/goods";
import { Shop } from "@rechop/ui/iso/shop";

import type { Content } from "../content/model";

const SHOPS: { assortment: Assortment; name: string }[] = [
  { name: "Pro", assortment: "boxes" },
  { name: "Paris", assortment: "mugs" },
  { name: "Lyon", assortment: "clothes" },
];

function Tag({ sign }: { sign: string }) {
  return (
    <g className="ease-settle origin-[60px_-128px] transition-transform duration-500 group-hover:rotate-12">
      <path
        d="M22-160h54l30 32-30 32H22a8 8 0 0 1-8-8v-48a8 8 0 0 1 8-8Z"
        fill="#fbf9f4"
      />
      <circle cx="90" cy="-128" fill="#a9492a" r="4.5" />
      <text
        dominantBaseline="central"
        fill="#2b241f"
        fontSize="40"
        fontWeight="800"
        textAnchor="middle"
        x="49"
        y="-127"
      >
        {sign}
      </text>
    </g>
  );
}

export function StoreRules({
  features,
}: {
  features: Content["stores"]["features"];
}) {
  return (
    <ul className="grid gap-x-8 gap-y-14 md:grid-cols-3">
      {features.map(({ text, title }, index) => {
        const shop = SHOPS[index] ?? { assortment: "mixed", name: "Rechop" };
        const sign = ["€", "%"][index];
        return (
          <li className="group settle" key={title}>
            <svg
              aria-hidden="true"
              className="ease-settle h-auto w-full max-w-90 overflow-visible transition-transform duration-500 group-hover:-translate-y-2"
              viewBox="-125 -185 250 270"
            >
              <Shop assortment={shop.assortment} name={shop.name} />
              {sign ? <Tag sign={sign} /> : null}
            </svg>
            <h3 className="mt-5 text-[2rem] leading-none font-extrabold tracking-[-0.035em]">
              {title}
            </h3>
            <p className="mt-3 max-w-80 text-xl leading-snug font-semibold">
              {text}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

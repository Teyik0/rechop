import { project, SAFFRON, translate } from "@rechop/ui/iso/geometry";
import { Shop } from "@rechop/ui/iso/shop";
import { Blocks } from "@rechop/ui/iso/solids";
import { Truck, Warehouse } from "@rechop/ui/iso/warehouse";
import type { CSSProperties, ReactNode } from "react";
import { useState } from "react";

import type { Content } from "../content/model";
import { buttonStyles } from "./buttons";

const HUB = { x: 0, y: 0, z: -6 };
const LYON = { x: 0, y: 0, z: 5.4 };
const DEPARTURE = { x: 0, y: 0, z: -2.3 };
const ARRIVAL = { x: 0, y: 0, z: 2.6 };

function Pill({ fill, text }: { fill: string; text: string }) {
  const width = text.length * 11 + 30;
  return (
    <>
      <rect
        fill={fill}
        height="38"
        rx="19"
        width={width}
        x={-width / 2}
        y="-19"
      />
      <text
        dominantBaseline="central"
        fill="#fbf9f4"
        fontSize="20"
        fontWeight="700"
        textAnchor="middle"
      >
        {text}
      </text>
    </>
  );
}

function Level({
  approved,
  at: { left, top },
  from,
  to,
}: {
  approved: boolean;
  at: { left: number; top: number };
  from: string;
  to: string;
}) {
  return (
    <g transform={`translate(${left} ${top})`}>
      <Pill fill="#1f1915" text={from} />
      {approved ? (
        <g className="pops" style={{ "--at": "1.7s" } as CSSProperties}>
          <Pill fill="#a9492a" text={to} />
        </g>
      ) : null}
    </g>
  );
}

function Transfer({ approved }: { approved: boolean }) {
  const [start, end] = [project(DEPARTURE), project(ARRIVAL)];
  return (
    <svg
      aria-hidden="true"
      className="scene h-auto w-full overflow-visible"
      viewBox="-285 -300 645 480"
    >
      <Blocks
        blocks={[
          { x: 0, y: -0.18, z: 0.2, width: 0.72, height: 0.08, depth: 6.4 },
        ]}
        color="#4a3d33"
      />
      <path
        className="flows"
        d={`M${start.left - 8} ${start.top - 2}L${end.left - 6} ${end.top + 1}`}
        fill="none"
        stroke={SAFFRON}
        strokeLinecap="round"
        strokeWidth="3.4"
      />
      <g transform={translate(HUB)}>
        <Warehouse name="Principal" />
      </g>
      {approved ? (
        <g transform={translate(DEPARTURE)}>
          <g
            className="drives"
            style={
              {
                "--lasts": "2.2s",
                "--to-x": `${end.left - start.left}px`,
                "--to-y": `${end.top - start.top}px`,
                animationIterationCount: 1,
              } as CSSProperties
            }
          >
            <Truck heading="z" />
          </g>
        </g>
      ) : null}
      <g transform={translate(LYON)}>
        <Shop assortment="mixed" name="Lyon" />
      </g>
      <Level
        approved={approved}
        at={project({ ...HUB, y: 4.2 })}
        from="Principal 138"
        to="Principal 118"
      />
      <Level
        approved={approved}
        at={project({ ...LYON, y: 4.4 })}
        from="Lyon 80"
        to="Lyon 100"
      />
    </svg>
  );
}

export function Assistant({
  assistant,
  children,
}: {
  assistant: Content["assistant"];
  children: ReactNode;
}) {
  const [approved, setApproved] = useState(false);
  return (
    <div className="grid items-center gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div>
        {children}
        <div className="bg-night text-paper mt-10 rounded-3xl p-5 shadow-[0_24px_60px_rgb(43_36_31/0.25)] sm:p-7">
          <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-[#40352c] px-4.5 py-3 text-lg">
            {assistant.question}
          </p>
          <p className="text-soft mt-5 text-lg">{assistant.answer}</p>
          <div className="border-saffron mt-5 rounded-2xl border-2 p-5">
            <p className="text-xl font-bold">
              {approved ? assistant.approved : assistant.change}
            </p>
            {approved ? (
              <p className="text-soft mt-2 text-lg" role="status">
                {assistant.approvedText}
              </p>
            ) : (
              <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-lg">
                {assistant.details.map(([name, value]) => (
                  <div className="contents" key={name}>
                    <dt className="text-soft">{name}</dt>
                    <dd className="font-bold">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <button
              className={`mt-5 ${approved ? `${buttonStyles.quiet} bg-field hover:bg-line` : buttonStyles.saffron}`}
              onClick={() => setApproved(!approved)}
              type="button"
            >
              {approved ? assistant.reset : assistant.approve}
            </button>
          </div>
        </div>
      </div>
      <Transfer approved={approved} />
    </div>
  );
}

import type { Point } from "@rechop/ui/iso/geometry";
import {
  CREAM,
  SAFFRON,
  shade,
  topFace,
  translate,
} from "@rechop/ui/iso/geometry";
import { Blocks } from "@rechop/ui/iso/solids";
import type { CSSProperties } from "react";
import { useEffect, useRef, useState } from "react";

import type { Content } from "../content/model";

const SIDES: readonly ((along: number, away: number) => Point)[] = [
  (along, away) => ({ x: -away, y: 0, z: along }),
  (along, away) => ({ x: along, y: 0, z: -away }),
  (along, away) => ({ x: along, y: 0, z: away }),
  (along, away) => ({ x: away, y: 0, z: along }),
];
const CARTS = SIDES.flatMap((place) =>
  Array.from({ length: 50 }, (_, index) =>
    place(((index % 10) - 4.5) * 0.92, 4 + Math.floor(index / 10) * 1.25),
  ),
).toSorted((a, b) => a.x + a.z - (b.x + b.z));
const UNITS = Array.from({ length: 50 }, (_, index) => ({
  x: ((index % 5) - 2) * 0.74,
  y: Math.floor(index / 25) * 0.7,
  z: (Math.floor((index % 25) / 5) - 2) * 0.74,
}));

const SLOTS = Array.from({ length: 25 }, (_, index) => ({
  x: ((index % 5) - 2) * 0.74,
  y: 0,
  z: (Math.floor(index / 5) - 2) * 0.74,
  width: 0.62,
  height: 0,
  depth: 0.62,
}));
const ORDERS_FILLED = 50;

const after = (seconds: number) => ({ "--at": `${seconds}s` }) as CSSProperties;

function Cart({ color }: { color: string }) {
  return (
    <>
      <Blocks
        blocks={[
          { x: -0.16, y: 0, z: 0.14, width: 0.1, height: 0.12, depth: 0.1 },
          { x: 0.16, y: 0, z: 0.14, width: 0.1, height: 0.12, depth: 0.1 },
          { x: 0.16, y: 0, z: -0.14, width: 0.1, height: 0.12, depth: 0.1 },
        ]}
        color="#8d8176"
      />
      <Blocks
        blocks={[
          { x: 0, y: 0.12, z: 0, width: 0.6, height: 0.34, depth: 0.44 },
        ]}
        color={color}
      />
      <path
        d={topFace({
          x: 0,
          y: 0.12,
          z: 0,
          width: 0.5,
          height: 0.34,
          depth: 0.34,
        })}
        fill={shade(color, -0.45)}
      />
      <Blocks
        blocks={[
          { x: -0.38, y: 0.52, z: 0, width: 0.2, height: 0.05, depth: 0.44 },
        ]}
        color={color}
      />
    </>
  );
}

function Scene() {
  return (
    <svg
      aria-hidden="true"
      className="scene h-auto w-full overflow-visible"
      viewBox="-385 -225 770 455"
    >
      <defs>
        <g id="cart">
          <Cart color="#6b6057" />
        </g>
        <g id="cart-served">
          <Cart color={SAFFRON} />
        </g>
        <g id="unit">
          <Blocks
            blocks={[
              { x: 0, y: 0, z: 0, width: 0.68, height: 0.66, depth: 0.68 },
            ]}
            color={SAFFRON}
          />
        </g>
      </defs>
      <Blocks
        blocks={[{ x: 0, y: -0.4, z: 0, width: 4.4, height: 0.4, depth: 4.4 }]}
        color={CREAM}
      />
      <path d={SLOTS.map(topFace).join("")} fill="#d5cab9" />
      {CARTS.map((cart, index) => {
        const rank = (index * 37) % CARTS.length;
        return (
          <g key={`${cart.x}/${cart.z}`} transform={translate(cart)}>
            <use href="#cart" />
            {rank < ORDERS_FILLED ? (
              <use
                className="pops"
                href="#cart-served"
                style={after(0.6 + rank * 0.034)}
              />
            ) : null}
          </g>
        );
      })}
      {UNITS.map((unit, index) => (
        <g key={`${unit.x}/${unit.y}/${unit.z}`} transform={translate(unit)}>
          <use
            className="leaves"
            href="#unit"
            style={after(0.5 + (UNITS.length - index) * 0.034)}
          />
        </g>
      ))}
    </svg>
  );
}

export function Rush({ rush }: { rush: Content["rush"] }) {
  const stage = useRef<HTMLDivElement>(null);
  const [run, setRun] = useState(0);
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setRun((current) => current + 1);
          observer.disconnect();
        }
      },
      { threshold: 0.45 },
    );
    if (stage.current) {
      observer.observe(stage.current);
    }
    return () => observer.disconnect();
  }, []);
  return (
    <div className="mx-auto mt-10 max-w-280" ref={stage}>
      <div className={run === 0 ? "[&_*]:[animation-play-state:paused]!" : ""}>
        <Scene key={run} />
      </div>
      <div className="mt-6 flex justify-center">
        <button
          className="border-line hover:border-saffron hover:text-saffron min-h-12 rounded-full border-2 px-6 font-bold transition-colors"
          onClick={() => setRun(run + 1)}
          type="button"
        >
          {rush.replay}
        </button>
      </div>
    </div>
  );
}

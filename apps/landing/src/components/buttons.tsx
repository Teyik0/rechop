import type { ReactNode } from "react";

import { SIGN_UP_URL } from "../lib/site";

const base =
  "inline-flex min-h-13 items-center justify-center gap-2.5 rounded-full px-6 text-[1.0625rem] font-bold transition-[transform,background-color] duration-200 active:scale-[0.97]";

export const buttonStyles = {
  dark: `${base} bg-night text-paper hover:bg-[#3a2f27]`,
  saffron: `${base} bg-saffron text-ink hover:bg-[#ffca68]`,
  quiet: `${base} hover:bg-ink/8`,
};

export function SignUp({
  children,
  tone = "dark",
}: {
  children: ReactNode;
  tone?: "dark" | "saffron";
}) {
  return (
    <a className={buttonStyles[tone]} href={SIGN_UP_URL}>
      {children}
    </a>
  );
}

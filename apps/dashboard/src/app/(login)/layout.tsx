import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { defineRoute } from "@teyik0/furin";

import { Logo } from "../../components/logo";
import { m } from "../../paraglide/messages";
import { StoreBlock } from "./components/store-block";

export const route = defineRoute("/(login)")
  .config({ mode: "ssg" })
  .layout(({ children }) => (
    <main className="grid min-h-svh lg:grid-cols-[1fr_minmax(28rem,40%)]">
      <style>{FONT}</style>
      <aside
        aria-hidden="true"
        className="sticky top-0 hidden h-svh flex-col overflow-hidden bg-[#f6ead6] p-12 font-['Hanken_Grotesk',sans-serif] text-[#2b241f] lg:flex"
      >
        <p className="flex items-center gap-2.5 text-xl font-extrabold tracking-[-0.03em]">
          <Logo className="size-8" />
          Rechop
        </p>
        <StoreBlock className="mx-auto min-h-0 w-full max-w-200 flex-1 overflow-visible" />
        <p className="text-[clamp(1.75rem,2.6vw,3rem)] leading-[1.02] font-extrabold tracking-[-0.035em]">
          <ParaglideMessage
            markup={{
              em: ({ children: text }) => (
                <span className="text-[#c8603a]">{text}</span>
              ),
            }}
            message={m.auth_tagline}
          />
        </p>
      </aside>
      <div className="flex items-center justify-center px-6 py-12">
        <div className="flex w-full max-w-sm flex-col gap-8">{children}</div>
      </div>
    </main>
  ));

const FONT =
  "@font-face{font-family:'Hanken Grotesk';src:url(/public/fonts/hanken-grotesk.woff2) format('woff2');font-weight:100 900;font-display:swap}";

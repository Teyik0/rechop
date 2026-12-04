import { defineRoute } from "@teyik0/furin";

export const route = defineRoute("/(auth)")
  .config({ mode: "ssg" })
  .layout(({ children }) => (
    <section className="fog px-gutter **:data-[slot=button]:text-label **:data-[slot=field-label]:first:text-label **:data-[slot=field-separator]:text-label **:data-[slot=input]:placeholder:text-ink/40 grid min-h-svh content-start items-center gap-5 bg-(image:--spot-hero) pt-30 pb-16 [--radius-lg:0px] **:data-[slot=button]:h-11 **:data-[slot=button]:uppercase **:data-[slot=field-label]:first:uppercase **:data-[slot=field-separator]:uppercase **:data-[slot=input]:h-11 **:data-[slot=input]:bg-white md:grid-cols-[minmax(0,1fr)_minmax(0,420px)] md:content-center md:gap-[clamp(32px,6vw,96px)] md:pt-[150px]">
      {children}
    </section>
  ));

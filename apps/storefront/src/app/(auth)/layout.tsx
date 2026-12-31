import { defineRoute } from "@teyik0/furin";

export const route = defineRoute("/(auth)")
  .config({ mode: "ssg" })
  .layout(({ children }) => (
    <section className="fog px-gutter grid min-h-svh content-start items-center gap-5 bg-(image:--spot-hero) pt-30 pb-16 md:grid-cols-[minmax(0,1fr)_minmax(0,420px)] md:content-center md:gap-[clamp(32px,6vw,96px)] md:pt-[150px]">
      {children}
    </section>
  ));

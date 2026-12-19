import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";

import { ghost, solid } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";

export const route = defineRoute("/checkout/success/")
  .config({ mode: "isr", revalidate: 3600 })
  .head(() => ({
    meta: [
      { title: m.checkout_success_meta_title() },
      { name: "description", content: m.checkout_success_meta_description() },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(() => (
    <section
      aria-labelledby="merci"
      className="px-gutter pt-30 md:pt-36"
      data-header="ink"
    >
      <div className="fog grid gap-4 bg-(image:--spot-cat) px-6 py-14 md:px-12 md:py-20">
        <p className="text-label uppercase opacity-80">
          {m.checkout_success_eyebrow()}
        </p>
        <h1
          className="text-[clamp(40px,6vw,72px)]/none font-light tracking-[-0.035em] text-balance"
          id="merci"
        >
          {m.checkout_success_title()}
        </h1>
        <p className="text-ink/80 max-w-[52ch]">
          {m.checkout_success_detail()}
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          <Link className={solid} hash="orders" to="/account">
            {m.checkout_success_track()}
          </Link>
          <Link className={ghost} to="/collection">
            {m.checkout_success_continue()}
          </Link>
        </div>
      </div>
    </section>
  ));

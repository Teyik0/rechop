import { defineRoute } from "@teyik0/furin";

import { ghost, solid } from "../../../lib/styles";

export const route = defineRoute("/commande/confirmee/")
  .config({ mode: "ssg" })
  .head(() => ({
    meta: [
      { title: "Commande confirmée — Spice World" },
      {
        name: "description",
        content: "Votre commande Spice World est confirmée.",
      },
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
        <p className="text-label uppercase opacity-80">Commande confirmée</p>
        <h1
          className="text-[clamp(40px,6vw,72px)]/none font-light tracking-[-0.035em] text-balance"
          id="merci"
        >
          Merci, vos épices sont en route.
        </h1>
        <p className="text-ink/80 max-w-[52ch]">
          Vous recevez un e-mail de confirmation. Nous expédions votre commande
          sous 48&nbsp;h depuis Paris.
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          <a className={solid} href="/compte#commandes">
            Suivre ma commande
          </a>
          <a className={ghost} href="/collection">
            Continuer mes achats
          </a>
        </div>
      </div>
    </section>
  ));

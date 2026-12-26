import { createFileRoute } from "@tanstack/react-router";

import { LegalText } from "../../components/legal-text";
import { readLegal } from "../../lib/legal";
import { useShop } from "../../lib/shop";
import { textsOf } from "../../lib/texts";

export const Route = createFileRoute("/{-$locale}/privacy")({
  loader: async ({ context: { locale } }) => (await readLegal(locale)).privacy,
  head: ({ match }) => ({
    meta: [
      {
        title: `${textsOf(match.context.locale).privacy} · ${match.context.store.name}`,
      },
    ],
  }),
  component: Page,
});

function Page() {
  const { texts } = useShop();
  return <LegalText text={Route.useLoaderData()} title={texts.privacy} />;
}

import {
  createRootRoute,
  HeadContent,
  Outlet,
  Scripts,
  useParams,
} from "@tanstack/react-router";
import type { ReactNode } from "react";

import { NotFound, Oops } from "../components/status";
import { localeOf, storeProfile } from "../lib/store";

import styles from "../styles.css?url";

export const Route = createRootRoute({
  beforeLoad: async () => ({ store: await storeProfile() }),
  head: ({ match }) => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: match.context.store?.name },
    ],
    links: [
      { rel: "stylesheet", href: styles },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
    ],
  }),
  shellComponent: Document,
  component: Outlet,
  notFoundComponent: NotFound,
  errorComponent: Oops,
});

function Document({ children }: { children: ReactNode }) {
  const { store } = Route.useRouteContext();
  const { locale } = useParams({ strict: false });
  return (
    <html lang={(store && localeOf(store, locale)) ?? "fr"}>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

import {
  createFileRoute,
  notFound,
  Outlet,
  redirect,
} from "@tanstack/react-router";

import { Footer } from "../../components/footer";
import { Header } from "../../components/header";
import { defaultLocale, localeOf } from "../../lib/store";

export const Route = createFileRoute("/{-$locale}")({
  beforeLoad: ({ context: { store }, location, params }) => {
    const locale = localeOf(store, params.locale);
    if (!locale) {
      throw notFound();
    }
    if (params.locale === defaultLocale(store)) {
      throw redirect({
        href: `${location.pathname.replace(`/${params.locale}`, "") || "/"}${location.searchStr}${location.hash ? `#${location.hash}` : ""}`,
        statusCode: 301,
      });
    }
    return { locale, prefix: params.locale };
  },
  component: Layout,
});

function Layout() {
  return (
    <>
      <Header />
      <main
        className="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-8"
        id="main"
      >
        <Outlet />
      </main>
      <Footer />
    </>
  );
}

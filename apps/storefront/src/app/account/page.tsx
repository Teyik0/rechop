import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { shopMcpResource } from "@rechop/server/lib/hosts/origins";
import { defer, defineRoute, notFound } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";
import type { ReactNode } from "react";
import { useActionState, useEffect, useState } from "react";

import { api, shopHeaders } from "../../lib/api";
import { authClient } from "../../lib/auth";
import { formatMonth } from "../../lib/format";
import { btn } from "../../lib/styles";
import { m } from "../../paraglide/messages";
import { Assistants } from "./components/assistants";
import { Data } from "./components/data";
import { Orders, PAGE } from "./components/orders";
import { Profile } from "./components/profile";
import { Deferred, Failure, Section } from "./components/row";
import { Security } from "./components/security";

export const route = defineRoute("/account/")
  .config({ mode: "ssr" })
  .loader(async ({ headers, locale, redirect, site }) => {
    const cookie = { cookie: headers.cookie ?? "" };
    const [session, store] = await Promise.all([
      authClient.getSession({
        query: { disableCookieCache: true },
        fetchOptions: { headers: cookie },
      }),
      api.stores.host({ host: site }).get(),
    ]);
    if (store.error) {
      if (store.error.status === 404) {
        notFound();
      }
      throw store.error;
    }
    const { id: storeId } = store.data;
    if (session.error) {
      throw new Error(session.error.message);
    }
    if (!session.data) {
      throw redirect(`/${locale}/sign-in`);
    }
    const { user } = session.data;
    const orders = (async () => {
      const { data, error } = await api.stores({ storeId }).orders.get({
        query: { take: PAGE },
        headers: { ...cookie, ...shopHeaders(site) },
      });
      if (error) {
        throw error;
      }
      return data;
    })();
    const hasPassword = (async () => {
      const { data, error } = await authClient.listAccounts({
        fetchOptions: { headers: cookie },
      });
      if (error) {
        throw new Error(error.message);
      }
      return data.some(({ providerId }) => providerId === "credential");
    })();
    const security = (async () => {
      const [sessions, passkeys] = await Promise.all([
        api.account.sessions.get({ headers: cookie }),
        authClient.passkey.listUserPasskeys({
          fetchOptions: { headers: cookie },
        }),
      ]);
      if (sessions.error) {
        throw sessions.error;
      }
      if (passkeys.error) {
        throw new Error(passkeys.error.message);
      }
      return { passkeys: passkeys.data, sessions: sessions.data };
    })();
    const apps = (async () => {
      const { data, error } = await api.account.apps.get({ headers: cookie });
      if (error) {
        throw error;
      }
      return data;
    })();
    return defer({
      apps,
      current: session.data.session.id,
      hasPassword,
      mcpUrl: shopMcpResource(site),
      orders,
      security,
      storeId,
      user,
    });
  })
  .head(() => ({
    meta: [
      { title: m.account_meta_title() },
      { name: "description", content: m.account_meta_description() },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(
    ({
      apps,
      current,
      hasPassword,
      mcpUrl,
      orders,
      security,
      storeId,
      user,
    }) => (
      <>
        <Hero
          aside={<SignOut />}
          title={
            <ParaglideMessage
              inputs={{ name: user.name }}
              markup={{ em: ({ children }) => <em>{children}</em> }}
              message={m.account_greeting}
            />
          }
        >
          <p className="text-label mt-4 flex flex-wrap gap-x-7 gap-y-2.5 uppercase opacity-85 md:mt-5.5">
            <span>
              {m.account_customer_since({ month: formatMonth(user.createdAt) })}
            </span>
            <span
              className="text-sm font-normal tracking-normal normal-case"
              translate="no"
            >
              {user.email}
            </span>
          </p>
        </Hero>
        <div className="bg-soft px-gutter -mb-24 grid gap-7 pb-48 md:grid-cols-[220px_minmax(0,1fr)] md:gap-[clamp(32px,6vw,96px)] md:pt-14">
          <Rail />
          <div className="grid gap-22">
            <Section id="orders" title={m.account_section_orders()}>
              <Deferred resolve={orders}>
                {(list) => <Orders orders={list} storeId={storeId} />}
              </Deferred>
            </Section>
            <Section id="profile" title={m.account_section_profile()}>
              <Profile
                email={user.email}
                emailVerified={user.emailVerified}
                hasPassword={hasPassword}
                name={user.name}
              />
            </Section>
            <Section id="security" title={m.account_section_security()}>
              <Deferred resolve={security}>
                {({ passkeys, sessions }) => (
                  <Security
                    current={current}
                    passkeys={passkeys}
                    sessions={sessions}
                  />
                )}
              </Deferred>
            </Section>
            <Section id="assistants" title={m.account_section_assistants()}>
              <Deferred resolve={apps}>
                {(list) => <Assistants apps={list} mcpUrl={mcpUrl} />}
              </Deferred>
            </Section>
            <Section id="data" title={m.account_section_data()}>
              <Data email={user.email} />
            </Section>
          </div>
        </div>
      </>
    ),
  );

const SECTIONS = [
  ["orders", m.account_section_orders],
  ["profile", m.account_section_profile],
  ["security", m.account_section_security],
  ["assistants", m.account_section_assistants],
  ["data", m.account_section_data],
] as const;

function Hero({
  aside,
  children,
  title,
}: {
  aside?: ReactNode;
  children?: ReactNode;
  title: ReactNode;
}) {
  return (
    <div className="fog px-gutter text-soft grid items-end gap-x-8 gap-y-4 bg-(image:--spot-hero) pt-30 pb-9 md:grid-cols-[minmax(0,1fr)_auto] md:pt-[150px] md:pb-14">
      <div>
        <p className="text-label uppercase opacity-80">{m.account_eyebrow()}</p>
        <h1 className="text-[clamp(34px,9vw,52px)]/none mt-2 font-light tracking-[-0.035em] wrap-anywhere md:mt-3.5 md:text-[clamp(44px,6vw,84px)] *:[em]:not-italic *:[em]:opacity-70">
          {title}
        </h1>
        {children}
      </div>
      {aside}
    </div>
  );
}

function Rail() {
  const [current, setCurrent] = useState<string>(SECTIONS[0][0]);
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setCurrent(entry.target.id);
          }
        }
      },
      { rootMargin: "-30% 0px -60% 0px" },
    );
    for (const [id] of SECTIONS) {
      const section = document.querySelector(`#${id}`);
      if (section) {
        observer.observe(section);
      }
    }
    return () => observer.disconnect();
  }, []);
  return (
    <nav
      aria-label={m.account_nav()}
      className="text-label bg-soft px-gutter -mx-gutter border-line sticky top-0 z-1 flex gap-5.5 overflow-x-auto border-b uppercase md:top-6 md:mx-0 md:grid md:gap-0 md:self-start md:border-b-0 md:px-0"
    >
      {SECTIONS.map(([id, label], index) => (
        <a
          aria-current={current === id ? "location" : undefined}
          className="text-mute aria-[current]:text-ink aria-[current]:border-ink md:border-line shrink-0 border-b-2 border-transparent pt-4 pb-[13px] md:border-t md:border-b-0 md:py-3 md:aria-[current]:border-t-2 md:aria-[current]:pt-[11px]"
          href={`#${id}`}
          key={id}
        >
          <span className="mr-3.5 opacity-60 max-md:hidden">
            {String(index + 1).padStart(2, "0")}
          </span>
          {label()}
        </a>
      ))}
    </nav>
  );
}

function SignOut() {
  const navigate = useNavigate();
  const [error, signOut, pending] = useActionState<string | undefined>(
    async () => {
      const { error: failure } = await authClient.signOut();
      if (failure) {
        return failure.message ?? m.account_sign_out_failed();
      }
      await navigate({ to: "/", replace: true });
    },
    undefined,
  );
  return (
    <form action={signOut} className="grid justify-items-start gap-1.5">
      <button
        className={`${btn} border-soft not-disabled:hover:bg-soft not-disabled:hover:text-ink border disabled:cursor-wait disabled:opacity-60`}
        disabled={pending}
        type="submit"
      >
        {m.account_sign_out()}
      </button>
      {error ? <Failure>{error}</Failure> : null}
    </form>
  );
}

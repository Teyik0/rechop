import { Await, defineRoute } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";
import type { ReactNode } from "react";
import { Suspense, useActionState, useEffect, useState } from "react";

import { api, authClient } from "../../lib/api";
import { formatMonth } from "../../lib/format";
import { btn } from "../../lib/styles";
import { Orders } from "./components/orders";
import { Profile } from "./components/profile";
import { Failure } from "./components/row";
import { Security } from "./components/security";

export const route = defineRoute("/compte/")
  .config({ mode: "isr", revalidate: 3600 })
  .requestLoader(async ({ headers }) => {
    const cookie = { cookie: headers.get("cookie") ?? "" };
    const [session, orders, sessions, passkeys, accounts] = await Promise.all([
      authClient.getSession({
        query: { disableCookieCache: true },
        fetchOptions: { headers: cookie },
      }),
      api.orders.get({
        query: { status: ["PAID", "FULFILLED", "CANCELLED", "REFUNDED"] },
        headers: cookie,
      }),
      api.account.sessions.get({ headers: cookie }),
      authClient.passkey.listUserPasskeys({
        fetchOptions: { headers: cookie },
      }),
      authClient.listAccounts({ fetchOptions: { headers: cookie } }),
    ]);
    if (session.error) {
      throw new Error(session.error.message);
    }
    if (!session.data) {
      return { account: null };
    }
    if (orders.error) {
      throw orders.error;
    }
    if (sessions.error) {
      throw sessions.error;
    }
    if (passkeys.error) {
      throw new Error(passkeys.error.message);
    }
    if (accounts.error) {
      throw new Error(accounts.error.message);
    }
    return {
      account: {
        current: session.data.session.id,
        hasPassword: accounts.data.some(
          ({ providerId }) => providerId === "credential",
        ),
        orders: orders.data,
        passkeys: passkeys.data,
        sessions: sessions.data,
        user: session.data.user,
      },
    };
  })
  .head(() => ({
    meta: [
      { title: "Mon compte — Spice World" },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ account }) => (
    <Suspense fallback={<Hero title="Bonjour." />}>
      <Await resolve={account}>
        {(data) =>
          data ? (
            <>
              <Hero
                aside={<SignOut />}
                title={
                  <>
                    Bonjour, <em>{data.user.name}.</em>
                  </>
                }
              >
                <p className="text-label mt-4 flex flex-wrap gap-x-7 gap-y-2.5 uppercase opacity-85 md:mt-5.5">
                  <span>Client depuis {formatMonth(data.user.createdAt)}</span>
                  <span>
                    {data.orders.length} commande
                    {data.orders.length > 1 ? "s" : ""}
                  </span>
                  <span
                    className="text-sm font-normal tracking-normal normal-case"
                    translate="no"
                  >
                    {data.user.email}
                  </span>
                </p>
              </Hero>
              <div className="bg-soft px-gutter -mb-24 grid gap-7 pb-48 md:grid-cols-[220px_minmax(0,1fr)] md:gap-[clamp(32px,6vw,96px)] md:pt-14">
                <Rail orders={data.orders.length} />
                <div className="grid gap-22">
                  <Orders orders={data.orders} />
                  <Profile
                    email={data.user.email}
                    emailVerified={data.user.emailVerified}
                    hasPassword={data.hasPassword}
                    name={data.user.name}
                  />
                  <Security
                    current={data.current}
                    passkeys={data.passkeys}
                    sessions={data.sessions}
                  />
                </div>
              </div>
            </>
          ) : (
            <ToSignIn />
          )
        }
      </Await>
    </Suspense>
  ));

const SECTIONS = [
  ["commandes", "Commandes"],
  ["profil", "Profil"],
  ["securite", "Sécurité"],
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
        <p className="text-label uppercase opacity-80">Compte client</p>
        <h1 className="text-[clamp(34px,9vw,52px)]/none mt-2 font-light tracking-[-0.035em] wrap-anywhere md:mt-3.5 md:text-[clamp(44px,6vw,84px)] *:[em]:not-italic *:[em]:opacity-70">
          {title}
        </h1>
        {children}
      </div>
      {aside}
    </div>
  );
}

function Rail({ orders }: { orders: number }) {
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
      aria-label="Compte"
      className="text-label bg-soft px-gutter -mx-gutter border-line sticky top-0 z-1 flex gap-5.5 overflow-x-auto border-b uppercase md:top-6 md:mx-0 md:grid md:gap-0 md:self-start md:border-b-0 md:px-0"
    >
      {SECTIONS.map(([id, label], index) => (
        <a
          aria-current={current === id ? "location" : undefined}
          className="text-mute aria-[current]:text-ink aria-[current]:border-ink md:border-line flex shrink-0 justify-between border-b-2 border-transparent pt-4 pb-[13px] md:border-t md:border-b-0 md:py-3 md:aria-[current]:border-t-2 md:aria-[current]:pt-[11px]"
          href={`#${id}`}
          key={id}
        >
          <span>
            <span className="mr-3.5 opacity-60 max-md:hidden">
              {String(index + 1).padStart(2, "0")}
            </span>
            {label}
          </span>
          {id === "commandes" ? (
            <span className="tabular-nums max-md:hidden">{orders}</span>
          ) : null}
        </a>
      ))}
    </nav>
  );
}

function ToSignIn() {
  const navigate = useNavigate();
  useEffect(() => {
    navigate({ to: "/connexion", replace: true });
  }, [navigate]);
  return <Hero title="Bonjour." />;
}

function SignOut() {
  const navigate = useNavigate();
  const [error, signOut, pending] = useActionState<string | undefined>(
    async () => {
      const { error: failure } = await authClient.signOut();
      if (failure) {
        return failure.message ?? "Déconnexion impossible. Réessayez.";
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
        Se déconnecter
      </button>
      {error ? <Failure>{error}</Failure> : null}
    </form>
  );
}

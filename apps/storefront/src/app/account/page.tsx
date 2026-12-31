import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { Customer } from "@rechop/sdk";
import { defineRoute, notFound } from "@teyik0/furin";
import { Link, useNavigate } from "@teyik0/furin/link";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import { useShopper } from "../../components/shopper";
import { pageError } from "../../lib/page-error";
import { rechop } from "../../lib/rechop";
import { accountError } from "../../lib/sign-in";
import { btn, solid } from "../../lib/styles";
import { m } from "../../paraglide/messages";
import { Connect } from "./components/connect";
import { Data } from "./components/data";
import { Orders } from "./components/orders";
import { Profile } from "./components/profile";
import { Section } from "./components/row";
import { Security } from "./components/security";

export const route = defineRoute("/account/")
  .config({ mode: "isr", revalidate: 60, expire: 120 })
  .loader(async () => {
    const { data: store, error } = await rechop.store();
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw pageError(error);
    }
    return { mcpUrl: store.mcpUrl };
  })
  .head(() => ({
    meta: [
      { title: m.account_meta_title() },
      { name: "description", content: m.account_meta_description() },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ mcpUrl }) => <Account mcpUrl={mcpUrl} />);

function Account({ mcpUrl }: { mcpUrl: string | null }) {
  const { customer, rechop: client, unread } = useShopper();
  const navigate = useNavigate();
  const [left, setLeft] = useState<"deleted" | "deleting" | "out">();
  const [secured, setSecured] = useState(0);
  const signedOut = customer === null && !left;
  useEffect(() => {
    if (signedOut) {
      navigate({ to: "/sign-in?returnTo=/account", replace: true });
    }
  }, [navigate, signedOut]);
  if (left === "deleted") {
    return <Deleted />;
  }
  if (!customer) {
    return (
      <div aria-busy="true" className="min-h-svh">
        <Hero title={m.account_eyebrow()}>
          {unread ? (
            <p className="mt-4 text-sm opacity-85 md:mt-5.5" role="status">
              {m.account_unread()}
            </p>
          ) : null}
        </Hero>
      </div>
    );
  }
  return (
    <>
      <Hero
        aside={
          <SignOut
            onLeave={async () => {
              setLeft("out");
              await client.account.signOut();
              await navigate({ to: "/", replace: true });
            }}
          />
        }
        title={<Greeting customer={customer} />}
      >
        <p className="mt-4 text-sm opacity-85 md:mt-5.5" translate="no">
          {customer.email}
        </p>
      </Hero>
      <div className="bg-soft px-gutter -mb-24 grid gap-7 pb-48 md:grid-cols-[220px_minmax(0,1fr)] md:gap-[clamp(32px,6vw,96px)] md:pt-14">
        <Rail />
        <div className="grid gap-22">
          <Section id="orders" title={m.account_section_orders()}>
            <Orders key={customer.id} />
          </Section>
          <Section id="profile" title={m.account_section_profile()}>
            <Profile
              customer={customer}
              onSecured={() => setSecured((times) => times + 1)}
            />
          </Section>
          <Section id="security" title={m.account_section_security()}>
            <Security key={`${customer.id}:${secured}`} />
          </Section>
          {mcpUrl ? (
            <Section id="assistants" title={m.account_section_assistants()}>
              <Connect mcpUrl={mcpUrl} />
            </Section>
          ) : null}
          <Section id="data" title={m.account_section_data()}>
            <Data
              customer={customer}
              onDelete={async (code) => {
                setLeft("deleting");
                const { error } = await client.account.delete(code);
                setLeft(error ? undefined : "deleted");
                return error ? accountError(error) : undefined;
              }}
            />
          </Section>
        </div>
      </div>
    </>
  );
}

const SECTIONS = [
  ["orders", m.account_section_orders],
  ["profile", m.account_section_profile],
  ["security", m.account_section_security],
  ["assistants", m.account_section_assistants],
  ["data", m.account_section_data],
] as const;

function Greeting({ customer }: { customer: Customer }) {
  return customer.name ? (
    <ParaglideMessage
      inputs={{ name: customer.name }}
      markup={{ em: ({ children }) => <em>{children}</em> }}
      message={m.account_greeting}
    />
  ) : (
    m.account_greeting_unnamed()
  );
}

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

function SignOut({ onLeave }: { onLeave: () => Promise<void> }) {
  return (
    <form action={onLeave}>
      <button
        className={`${btn} border-soft not-disabled:hover:bg-soft not-disabled:hover:text-ink border disabled:cursor-wait disabled:opacity-60`}
        type="submit"
      >
        {m.account_sign_out()}
      </button>
    </form>
  );
}

function Deleted() {
  return (
    <section
      aria-labelledby="supprime"
      className="px-gutter min-h-svh pt-30 md:pt-36"
      data-header="ink"
    >
      <div className="fog grid justify-items-start gap-4 bg-(image:--spot-cat) px-6 py-14 md:px-12 md:py-20">
        <p className="text-label uppercase opacity-80">{m.account_eyebrow()}</p>
        <h1
          className="text-[clamp(40px,6vw,72px)]/none font-light tracking-[-0.035em] text-balance"
          id="supprime"
          role="status"
        >
          {m.account_delete_done_title()}
        </h1>
        <p className="text-ink/80 max-w-[52ch]">
          {m.account_delete_done_text()}
        </p>
        <Link className={solid} to="/">
          {m.account_delete_home()}
        </Link>
      </div>
    </section>
  );
}

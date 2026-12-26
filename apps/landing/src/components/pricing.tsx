import type { Content } from "../content/model";
import { CONTACT_EMAIL, TEMPLATE_URL } from "../lib/site";
import { buttonStyles } from "./buttons";

export function Pricing({ pricing }: { pricing: Content["pricing"] }) {
  const { note, plans, site } = pricing;
  const offers = [
    {
      ...site.agent,
      href: TEMPLATE_URL,
      style: `${buttonStyles.quiet} border-ink border-2`,
    },
    {
      ...site.install,
      href: `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(site.install.subject)}`,
      style: buttonStyles.dark,
    },
  ];
  return (
    <>
      <ul className="mt-14 grid gap-x-12 gap-y-12 md:grid-cols-3">
        {plans.map(({ features, name, period, price }) => (
          <li className="border-ink border-t-3 pt-6" key={name}>
            <h3 className="text-2xl font-extrabold tracking-[-0.03em]">
              {name}
            </h3>
            <p className="mt-4 flex items-baseline gap-2.5">
              <span className="text-[clamp(3.5rem,7vw,5.5rem)] leading-none font-extrabold tracking-[-0.055em] whitespace-nowrap">
                {price}
              </span>
              <span className="text-lg font-semibold">{period}</span>
            </p>
            <ul className="mt-6 grid gap-2 text-xl leading-snug font-medium">
              {features.map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <p className="text-ink/80 mt-10 text-lg">{note}</p>
      <h3 className="mt-20 text-[clamp(2rem,4vw,3.25rem)] leading-none font-extrabold tracking-[-0.045em] text-balance">
        {site.title}
      </h3>
      <ul className="mt-10 grid gap-x-16 md:grid-cols-2">
        {offers.map(({ href, link, style, text, title }) => (
          <li
            className="border-ink/15 flex flex-col items-start border-t py-7"
            key={title}
          >
            <h4 className="text-2xl leading-tight font-extrabold tracking-[-0.03em]">
              {title}
            </h4>
            <p className="mt-3 mb-6 max-w-[40ch] text-xl leading-snug font-medium">
              {text}
            </p>
            <a className={`${style} mt-auto`} href={href}>
              {link}
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

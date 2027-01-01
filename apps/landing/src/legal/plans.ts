import {
  PLAN_NAMES,
  PLANS,
} from "@rechop/server/modules/subscriptions/constants";

const NAMES = { FREE: "Free", PRO: "Pro", MAX: "Max" } as const;

const FORMAT = {
  fr: { region: "fr-FR", monthly: (price: string) => `${price} par mois` },
  en: { region: "en-GB", monthly: (price: string) => `${price} a month` },
} as const;

export const planRows = (locale: keyof typeof FORMAT) => {
  const { region, monthly } = FORMAT[locale];
  const price = new Intl.NumberFormat(region, {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  });
  const fee = new Intl.NumberFormat(region, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  return PLAN_NAMES.map((plan) => {
    const { feeBps, monthly: cents } = PLANS[plan];
    const subscription = price.format(cents / 100);
    return `| ${NAMES[plan]} | ${cents === 0 ? subscription : monthly(subscription)} | ${fee.format(feeBps / 10_000)} |`;
  }).join("\n");
};

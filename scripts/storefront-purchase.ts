import { appendFile } from "node:fs/promises";

import type { Frame, Page } from "playwright-core";
import { chromium } from "playwright-core";

const SHOP = Bun.env.SHOP_URL ?? "http://localhost:4172";
const { SHOTS } = Bun.env;
const BUY_IN = (Bun.env.BUY_IN ?? "fr").split(",");
const STRIPE_PAGE = /^https:\/\/checkout\.stripe\.com\//u;
const CART_PAGE = /\/cart/u;
const CHECKOUT_PAGE = /\/checkout/u;
const ORDER_NUMBER = /(?:Order no\.|Commande n°)\s*(?<number>\d+)/u;

const TEXTS = {
  fr: {
    addToCart: "Ajouter au panier",
    viewCart: "Voir le panier",
    checkout: "Passer au paiement",
    name: "Nom complet",
    email: "Adresse e-mail",
    street: "Adresse",
    postalCode: "Code postal",
    city: "Ville",
    terms: /J’ai lu et j’accepte/u,
    pay: "Payer avec Stripe",
    thanks: "Merci, vos épices sont en route.",
    missing: "Cette page n’existe pas, ou plus.",
  },
  en: {
    addToCart: "Add to cart",
    viewCart: "View cart",
    checkout: "Proceed to checkout",
    name: "Full name",
    email: "Email address",
    street: "Address",
    postalCode: "Postal code",
    city: "City",
    terms: /I have read and accept/u,
    pay: "Pay with Stripe",
    thanks: "Thank you, your spices are on their way.",
    missing: "This page does not exist, or no longer does.",
  },
} as const;
type Locale = keyof typeof TEXTS;

const PAGES = [
  "/",
  "/collection",
  "/collection?kind=BUNDLE",
  "/cart",
  "/sign-in",
  "/legal",
  "/terms",
  "/privacy",
  "/withdrawal",
];

const browser = await chromium.launch({ executablePath: Bun.env.CHROME_PATH });
const failures: string[] = [];

try {
  await Promise.all((Object.keys(TEXTS) as Locale[]).map(renders));
  for (const locale of BUY_IN as Locale[]) {
    // biome-ignore lint/performance/noAwaitInLoops: one purchase at a time, so a failure names its language
    await buys(locale);
  }
} finally {
  await browser.close();
}

if (failures.length) {
  throw new Error(`The shop failed:\n${failures.join("\n")}`);
}

async function open(locale: Locale) {
  const page = await browser.newPage({
    locale: locale === "fr" ? "fr-FR" : "en-GB",
    viewport: { width: 1280, height: 900 },
  });
  page.on("pageerror", (error) =>
    failures.push(`${page.url()}: ${error.message}`),
  );
  page.on("console", (message) => {
    const text = message.text();
    if (
      message.type() === "error" &&
      !text.includes("stripe") &&
      !(page.url().includes("/nope") && text.includes("404"))
    ) {
      failures.push(`${page.url()}: ${text}`);
    }
  });
  return page;
}

async function shot(page: Page, name: string) {
  if (SHOTS) {
    await page.screenshot({ fullPage: true, path: `${SHOTS}/${name}.png` });
  }
}

async function renders(locale: Locale) {
  const html = await (await fetch(`${SHOP}/${locale}/collection`)).text();
  if (!html.includes(`href="/${locale}/products/`)) {
    failures.push(
      `/${locale}/collection sent no product link before JavaScript ran`,
    );
  }
  const page = await open(locale);
  const product = await firstProduct(page, `/${locale}/collection`);
  const pack = await firstProduct(page, `/${locale}/collection?kind=BUNDLE`);
  const paths = [...PAGES.map((path) => `/${locale}${path}`), product, pack];
  for (const path of paths) {
    // biome-ignore lint/performance/noAwaitInLoops: one tab visits the pages in turn
    const response = await page.goto(`${SHOP}${path}`, {
      waitUntil: "networkidle",
    });
    if (response?.status() !== 200) {
      failures.push(`${path} answered ${response?.status()}`);
    }
    await shot(page, path.slice(1).replaceAll(/[/?=]/gu, "-"));
  }
  for (const path of [`/${locale}/products/nope`, `/${locale}/nope`]) {
    // biome-ignore lint/performance/noAwaitInLoops: one tab visits the pages in turn
    const missing = await page.goto(`${SHOP}${path}`, {
      waitUntil: "networkidle",
    });
    if (missing?.status() !== 404) {
      failures.push(`${path} answered ${missing?.status()}`);
    }
    await page.getByRole("heading", { name: TEXTS[locale].missing }).waitFor();
    if (!(await page.getByRole("banner").count())) {
      failures.push(`${path} lost the header of the shop`);
    }
    await shot(page, path.slice(1).replaceAll("/", "-"));
  }
  await page.close();
  console.info(`${locale}: ${paths.length + 2} pages rendered`);
}

async function firstProduct(page: Page, listing: string) {
  await page.goto(`${SHOP}${listing}`, { waitUntil: "networkidle" });
  const href = await page
    .locator('main a[href*="/products/"]')
    .first()
    .getAttribute("href");
  if (!href) {
    throw new Error(`${listing} shows no product`);
  }
  return href;
}

async function buys(locale: Locale) {
  const text = TEXTS[locale];
  const page = await open(locale);
  try {
    await page.goto(
      `${SHOP}${await firstProduct(page, `/${locale}/collection`)}`,
      {
        waitUntil: "networkidle",
      },
    );
    await page.getByRole("button", { name: text.addToCart }).click();
    await page.getByRole("link", { name: text.viewCart }).first().click();
    await page.waitForURL(CART_PAGE);
    await shot(page, `${locale}-buy-1-cart`);
    await page.getByRole("link", { name: text.checkout }).click();
    await page.waitForURL(CHECKOUT_PAGE);
    await page.getByLabel(text.name).fill("Camille Martin");
    await page.getByLabel(text.email).fill("delivered@resend.dev");
    await page
      .getByLabel(text.street, { exact: true })
      .fill("10 rue de Rivoli");
    await page.getByLabel(text.postalCode).fill("75004");
    await page.getByLabel(text.city).fill("Paris");
    await page.getByLabel(text.terms).check();
    await shot(page, `${locale}-buy-2-checkout`);
    await page.getByRole("button", { name: text.pay }).click();
    await page.waitForURL(STRIPE_PAGE, { timeout: 30_000 });
    const card = await cardFrame(page);
    await card.locator("input[name=number]").fill("4242 4242 4242 4242");
    await card.locator("input[name=expiry]").fill("12 / 34");
    await card.locator("input[name=cvc]").fill("123");
    await card.locator("input[name=name]").fill("Camille Martin");
    await billInFranceWithoutLink(card);
    await shot(page, `${locale}-buy-3-stripe`);
    await card.locator("[data-testid=payment-form-submit-button]").click();
    await page.waitForURL((url) => url.origin === SHOP, { timeout: 60_000 });
    await page.getByRole("heading", { name: text.thanks }).waitFor();
    await shot(page, `${locale}-buy-4-paid`);
    const number = ORDER_NUMBER.exec(
      (await page.locator("main").textContent()) ?? "",
    )?.groups?.number;
    if (!number) {
      throw new Error("The confirmation page shows no order number");
    }
    console.info(`${locale}: order ${number} paid with 4242`);
    if (Bun.env.ORDERS_FILE) {
      await appendFile(Bun.env.ORDERS_FILE, `${number}\n`);
    }
  } catch (failure) {
    await page.screenshot({
      fullPage: true,
      path: `${SHOTS ?? "."}/purchase-failed-${locale}.png`,
    });
    console.error(page.url(), await page.getByRole("alert").allInnerTexts());
    throw failure;
  } finally {
    await page.close();
  }
}

async function billInFranceWithoutLink(card: Frame) {
  await card.locator("select[name=country]").selectOption("FR");
  await card.locator("input[name=linkOptIn]").setChecked(false);
}

async function hasCardField(frame: Frame) {
  try {
    return (await frame.locator("input[name=number]").count()) > 0;
  } catch {
    return false;
  }
}

async function cardFrame(page: Page, tries = 60): Promise<Frame> {
  const frames = page.frames();
  const found = await Promise.all(frames.map(hasCardField));
  const card = frames.find((_, index) => found[index]);
  if (card) {
    return card;
  }
  if (tries === 0) {
    throw new Error("Stripe's page shows no card field");
  }
  await Bun.sleep(500);
  return cardFrame(page, tries - 1);
}

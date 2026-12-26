import { chromium } from "playwright-core";

const SHOP = Bun.env.SHOP_URL ?? "http://localhost:4173";
const STRIPE_PAGE = /^https:\/\/checkout\.stripe\.com\//u;

const html = await (await fetch(`${SHOP}/fr`)).text();
if (!html.includes('href="/fr/products/')) {
  throw new Error("The catalog sent no product link before JavaScript ran");
}

const browser = await chromium.launch({ executablePath: Bun.env.CHROME_PATH });
const page = await browser.newPage({
  locale: "fr-FR",
  viewport: { width: 1280, height: 900 },
});
const errors: string[] = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error" && !message.text().includes("stripe")) {
    errors.push(message.text());
  }
});

try {
  await page.goto(`${SHOP}/fr`);
  await page.locator("main ul li h2 a").first().click();
  await page.waitForURL(/\/products\//u);
  await page.getByRole("button", { name: /Ajouter au panier/u }).click();
  await page.getByText("Ajouté au panier").waitFor();
  await page.goto(`${SHOP}/fr/checkout`);
  await page.getByLabel("Nom et prénom").fill("Camille Martin");
  await page.getByLabel("Adresse e-mail").fill("delivered@resend.dev");
  await page.getByLabel("Adresse", { exact: true }).fill("10 rue de Rivoli");
  await page.getByLabel("Code postal").fill("75004");
  await page.getByLabel("Ville").fill("Paris");
  await page.locator('input[name="accepted"]').check();
  await page.getByRole("button", { name: "Payer" }).click();
  await page.waitForURL(STRIPE_PAGE, { timeout: 30_000 });
} catch (failure) {
  await page.screenshot({ fullPage: true, path: "purchase-failed.png" });
  const alert = await page.getByRole("alert").allInnerTexts();
  console.error(page.url(), alert);
  throw failure;
} finally {
  await browser.close();
}

if (errors.length) {
  throw new Error(`The pages logged errors: ${errors.join("\n")}`);
}
console.log("The purchase reached Stripe's payment page");

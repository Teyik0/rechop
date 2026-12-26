import { chromium } from "playwright-core";

const SHOP = Bun.env.SHOP_URL ?? "http://localhost:4180";
const STRIPE_PAGE = /^https:\/\/checkout\.stripe\.com\//u;
const PAGES = ["/", "/react/"];
const ADD = /^Ajouter/u;

const browser = await chromium.launch({ executablePath: Bun.env.CHROME_PATH });
const errors: string[] = [];
const buy = async (path: string) => {
  const context = await browser.newContext({ locale: "fr-FR" });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${path}: ${error.message}`));
  try {
    await page.goto(`${SHOP}${path}`);
    await page.locator("main:not([data-hydrated=false])").waitFor();
    await page.getByRole("button", { name: ADD }).first().click();
    await page.getByRole("status").filter({ hasText: "added" }).waitFor();
    await page.locator("#total").filter({ hasText: "€" }).waitFor();
    await page.getByLabel("Nom").fill("Camille Martin");
    await page.getByLabel("E-mail").fill("delivered@resend.dev");
    await page.getByLabel("Adresse").fill("10 rue de Rivoli");
    await page.getByLabel("Code postal").fill("75004");
    await page.getByLabel("Ville").fill("Paris");
    await page.locator("#accepted").check();
    await page.locator("#pay:enabled").click();
    await page.waitForURL(STRIPE_PAGE, { timeout: 30_000 });
    console.log(`${path}: the purchase reached Stripe's payment page`);
  } catch (failure) {
    await page.screenshot({
      fullPage: true,
      path: `purchase-failed${path.replaceAll("/", "-")}.png`,
    });
    console.error(
      path,
      page.url(),
      await page.locator("#alert").textContent(),
      await page.locator("#state").textContent(),
    );
    throw failure;
  } finally {
    await context.close();
  }
};
try {
  await Promise.all(PAGES.map(buy));
} finally {
  await browser.close();
}
if (errors.length) {
  throw new Error(`The pages threw: ${errors.join("\n")}`);
}

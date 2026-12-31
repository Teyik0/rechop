import { cp } from "node:fs/promises";
import { join } from "node:path";

import type { Browser } from "playwright-core";
import { chromium } from "playwright-core";

import { payWith4242, reachStripe } from "./stripe-payment";

const USAGE =
  "Usage: RECHOP_STORE_ID=… [RECHOP_API_URL=…] bun scripts/docs-start.ts <folder where @rechop/sdk is installed>";
const START = join(import.meta.dir, "../packages/sdk/consumer/docs/start");
const PLACEHOLDER = 'createRechop({ storeId: "your-store-id" })';
const PORT = Number(Bun.env.START_PORT ?? 4310);
const SHOP = `http://localhost:${PORT}`;
const PAID = /Thank you: order \d+ is paid\./u;

const [folder] = Bun.argv.slice(2);
const { RECHOP_STORE_ID, RECHOP_API_URL, CHROME_PATH, SHOTS } = Bun.env;
if (!(folder && RECHOP_STORE_ID)) {
  throw new Error(USAGE);
}

const site = join(folder, "docs-start");
await cp(START, site, { recursive: true });
const client = await Bun.file(join(site, "rechop.ts")).text();
if (!client.includes(PLACEHOLDER)) {
  throw new Error(
    `packages/sdk/consumer/docs/start/rechop.ts no longer holds ${PLACEHOLDER}, which this check replaces`,
  );
}
await Bun.write(
  join(site, "rechop.ts"),
  client.replace(
    PLACEHOLDER,
    `createRechop(${JSON.stringify({ storeId: RECHOP_STORE_ID, ...(RECHOP_API_URL && { apiUrl: RECHOP_API_URL }) })})`,
  ),
);

const server = Bun.spawn(
  [
    "bun",
    `--port=${PORT}`,
    "./index.html",
    "./thanks.html",
    "./withdrawal.html",
  ],
  { cwd: site, stdout: "inherit", stderr: "inherit" },
);
const listening = async () => {
  try {
    return (await fetch(SHOP)).ok;
  } catch {
    return false;
  }
};
const ready = async (tries = 60): Promise<void> => {
  if (await listening()) {
    return;
  }
  if (tries === 0) {
    throw new Error(`${SHOP} never answered`);
  }
  await Bun.sleep(500);
  return ready(tries - 1);
};

const errors: string[] = [];
let browser: Browser | undefined;
try {
  browser = await chromium.launch({ executablePath: CHROME_PATH });
  await ready();
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
  });
  page.on("pageerror", (error) => errors.push(error.message));
  const shot = async (name: string) => {
    if (SHOTS) {
      await page.screenshot({
        fullPage: true,
        path: `${SHOTS}/start-${name}.png`,
      });
    }
  };
  try {
    await page.goto(SHOP);
    await page.locator("#products button:enabled").first().click();
    await page.getByRole("status").filter({ hasText: "added" }).waitFor();
    await page.locator("#total").filter({ hasText: /\d/u }).waitFor();
    await page.getByLabel("Name").fill("Camille Martin");
    await page.getByLabel("Email").fill("delivered@resend.dev");
    await page.getByLabel("Address").fill("10 rue de Rivoli");
    await page.getByLabel("Postal code").fill("75004");
    await page.getByLabel("City").fill("Paris");
    await page.getByLabel("I accept the terms of sale").check();
    await shot("1-shop");
    await page.locator("#pay:enabled").click();
    await reachStripe(page);
    await payWith4242(page, shot);
    await page.waitForURL(`${SHOP}/thanks?**`, { timeout: 60_000 });
    await page.locator("#thanks").filter({ hasText: PAID }).waitFor();
    await shot("2-paid");
    console.info(
      `The Start page of the docs sold: ${await page.locator("#thanks").textContent()}`,
    );
  } catch (failure) {
    await page.screenshot({
      fullPage: true,
      path: `${SHOTS ?? "."}/start-failed.png`,
    });
    console.error(page.url(), await page.locator("#alert").textContent());
    throw failure;
  }
} finally {
  await browser?.close();
  server.kill();
}
if (errors.length) {
  throw new Error(`The pages threw:\n${errors.join("\n")}`);
}

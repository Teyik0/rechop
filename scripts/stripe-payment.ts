import type { Frame, Page } from "playwright-core";

const STRIPE_PAGE = /^https:\/\/checkout\.stripe\.com\//u;

const hasCardField = async (frame: Frame) => {
  try {
    return (await frame.locator("input[name=number]").count()) > 0;
  } catch {
    return false;
  }
};

const cardFrame = async (page: Page, tries = 60): Promise<Frame> => {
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
};

export const reachStripe = (page: Page) =>
  page.waitForURL(STRIPE_PAGE, { timeout: 30_000 });

export const payWith4242 = async (
  page: Page,
  shot: (name: string) => Promise<void> = async () => undefined,
) => {
  const card = await cardFrame(page);
  await card.locator("input[name=number]").fill("4242 4242 4242 4242");
  await card.locator("input[name=expiry]").fill("12 / 34");
  await card.locator("input[name=cvc]").fill("123");
  await card.locator("input[name=name]").fill("Camille Martin");
  await card.locator("select[name=country]").selectOption("FR");
  await card.locator("input[name=linkOptIn]").setChecked(false);
  await shot("stripe");
  await card.locator("[data-testid=payment-form-submit-button]").click();
};

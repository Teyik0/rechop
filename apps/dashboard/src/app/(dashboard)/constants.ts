import { SHOP_TIME_ZONE } from "@spice-world/server/modules/orders/model";
import type * as ProductModel from "@spice-world/server/modules/products/model";

export const RECENT_ORDERS = { take: 5 };

export const LOW_STOCK = {
  stock: "low",
  sortBy: "level",
  sortDir: "asc",
  take: 5,
} satisfies Omit<ProductModel.getQuery, "locale">;

export const hourIn = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  hourCycle: "h23",
  timeZone: SHOP_TIME_ZONE,
});

export const today = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
  timeZone: SHOP_TIME_ZONE,
});

export const GREETINGS = [
  [18, "Good evening"],
  [12, "Good afternoon"],
  [0, "Good morning"],
] as const;

export const ROW =
  "hover:bg-primary/5 has-[a:focus-visible]:bg-primary/5 relative flex items-center gap-3 px-4";

export const ICON_TONE = {
  neutral: "bg-muted text-muted-foreground",
  warning: "bg-warning/10 text-warning dark:bg-warning/20",
  destructive: "bg-destructive/10 text-destructive dark:bg-destructive/20",
};

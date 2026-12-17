import type * as InventoryModel from "@rechop/server/modules/inventories/model";
import { SHOP_TIME_ZONE } from "@rechop/server/modules/orders/model";

import { PAID_STATUSES } from "./orders/constants";

export const RECENT_ORDERS = { status: PAID_STATUSES, take: 5 };

export const LOW_STOCK = {
  state: "low",
  sortBy: "level",
  take: 5,
} satisfies InventoryModel.getQuery;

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

export const VIEW_ALL =
  "text-muted-foreground hover:text-foreground focus-visible:text-foreground ml-auto inline-flex items-center gap-1 text-xs focus-visible:underline focus-visible:outline-none";

export const ICON_TONE = {
  neutral: "bg-muted text-muted-foreground",
  warning: "bg-warning/10 text-warning dark:bg-warning/20",
  destructive: "bg-destructive/10 text-destructive dark:bg-destructive/20",
};

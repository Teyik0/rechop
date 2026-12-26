import type { Language } from "./brand";

export interface PickupTime {
  at: Date;
  timeZone: string;
}

export const pickupTime = ({ at, timeZone }: PickupTime, language: Language) =>
  new Intl.DateTimeFormat(language === "en" ? "en-GB" : language, {
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    month: "long",
    timeZone,
    weekday: "long",
  }).format(at);

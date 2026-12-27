import { Calendar } from "@rechop/ui/components/calendar";
import { fr } from "@rechop/ui/lib/calendar-locale";
import type { ComponentProps } from "react";

import { getLocale } from "../paraglide/runtime";

export const LocalCalendar = (props: ComponentProps<typeof Calendar>) => (
  <Calendar
    locale={getLocale() === "fr" ? fr : undefined}
    weekStartsOn={1}
    {...props}
  />
);

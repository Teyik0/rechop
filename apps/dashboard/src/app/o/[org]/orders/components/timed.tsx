import { ParaglideMessage } from "@inlang/paraglide-js-react";

import type { m } from "../../../../../paraglide/messages";

export function Timed({
  at,
  message,
  when,
}: {
  at: Date;
  message: typeof m.orders_paid_at;
  when: string;
}) {
  return (
    <ParaglideMessage
      inputs={{ when }}
      markup={{
        time: ({ children }) => (
          <time dateTime={new Date(at).toISOString()} suppressHydrationWarning>
            {children}
          </time>
        ),
      }}
      message={message}
    />
  );
}

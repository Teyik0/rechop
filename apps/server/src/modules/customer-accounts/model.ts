import type { UnwrapSchema } from "elysia";

import { LANGUAGE_CODES } from "../locales/model";
import { buyerEmail, shopperOrder } from "../orders/model";
import { t, uuid } from "../shared";
import {
  CODE_DIGITS,
  CODE_PURPOSES,
  MAX_NAME_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  SESSION_VIAS,
} from "./constants";

const name = t.String({
  minLength: 1,
  maxLength: MAX_NAME_LENGTH,
  pattern: "\\S",
});

const password = t.String({
  minLength: MIN_PASSWORD_LENGTH,
  maxLength: MAX_PASSWORD_LENGTH,
  description: `At least ${MIN_PASSWORD_LENGTH} characters. One found in a data breach is refused (PASSWORD_COMPROMISED).`,
});

const typedCode = t.ObjectClosed(
  {
    id: t.String({
      ...uuid,
      description: "The id the code request returned, kept by the page.",
    }),
    value: t.String({
      pattern: `^[0-9]{${CODE_DIGITS}}$`,
      description: "The digits the customer read in the email.",
    }),
  },
  {
    description:
      "A code proves the mailbox. Five wrong tries or ten minutes end it.",
  },
);

export const codeQuery = t.ObjectClosed({
  locale: t.Optional(
    t.UnionEnum(LANGUAGE_CODES, {
      description:
        "The language of the email, one the store serves; its default language when omitted.",
    }),
  ),
});
export type codeQuery = UnwrapSchema<typeof codeQuery>;

export const codeBody = t.ObjectClosed({
  email: buyerEmail,
  purpose: t.Optional(
    t.UnionEnum(CODE_PURPOSES, {
      description:
        "What the code will do, named in its email, and nothing else: signIn (the default) opens a session, password sets the password of the account and opens a session, deletion deletes the account.",
    }),
  ),
});
export type codeBody = UnwrapSchema<typeof codeBody>;

export const codeSent = t.ObjectClosed({
  id: t.String({
    ...uuid,
    description:
      "Send it back with the digits the customer types. The email never shows it, so someone who only guesses digits cannot use up the tries.",
  }),
});
export type codeSent = UnwrapSchema<typeof codeSent>;

export const sessionBody = t.Union(
  [
    t.ObjectClosed(
      { email: buyerEmail, password },
      { description: "Sign in with the password of the account." },
    ),
    t.ObjectClosed(
      { email: buyerEmail, code: typedCode },
      {
        description:
          "Sign in with a signIn code. An email without an account gets one, with no password.",
      },
    ),
    t.ObjectClosed(
      {
        email: buyerEmail,
        code: typedCode,
        password,
        name: t.Optional(name),
      },
      {
        description:
          "Sign up, or choose a new password, with a password code: the account of this email is opened when it has none, takes this password and this name, and its other sessions are closed.",
      },
    ),
  ],
  {
    description:
      "One of three ways in. Nothing in an answer says whether the email already had an account.",
  },
);
export type sessionBody = UnwrapSchema<typeof sessionBody>;

export const customer = t.ObjectClosed({
  id: uuid,
  email: t.String(),
  name: t.Nullable(t.String()),
  hasPassword: t.Boolean(),
});
export type customer = UnwrapSchema<typeof customer>;

export const signedIn = t.ObjectClosed({
  token: t.String({
    description:
      "The session of this customer in this store. Send it as Authorization: Bearer on the calls made for them, and keep it out of URLs. It works from the site it was opened on, 30 days after its last use and 6 months at most.",
  }),
  customer,
});
export type signedIn = UnwrapSchema<typeof signedIn>;

export const updateBody = t.ObjectClosed({ name });
export type updateBody = UnwrapSchema<typeof updateBody>;

export const sessionItem = t.ObjectClosed({
  id: uuid,
  current: t.Boolean(),
  via: t.UnionEnum(SESSION_VIAS),
  origin: t.String({ description: "The site the session was opened on." }),
  userAgent: t.Nullable(t.String()),
  createdAt: t.Date(),
  lastSeenAt: t.Date(),
});
export type sessionItem = UnwrapSchema<typeof sessionItem>;

export const sessionParams = t.Object({
  storeId: uuid,
  id: t.Union([uuid, t.Literal("current")], {
    description: "A session of the customer, or current for the one that asks.",
  }),
});
export type sessionParams = UnwrapSchema<typeof sessionParams>;

export const closed = t.ObjectClosed({
  id: uuid,
  current: t.Boolean({
    description:
      "true when the session closed is the one that asked: its token no longer works.",
  }),
});

export const deletionBody = t.ObjectClosed({ code: typedCode });
export type deletionBody = UnwrapSchema<typeof deletionBody>;

export const deleted = t.ObjectClosed({ id: uuid });

export const exported = t.ObjectClosed({
  exportedAt: t.Date(),
  merchant: t.String(),
  account: t.ObjectClosed({
    id: uuid,
    email: t.String(),
    name: t.Nullable(t.String()),
    hasPassword: t.Boolean(),
    customerSince: t.Date(),
    emailVerifiedAt: t.Date(),
  }),
  sessions: t.ArrayUnbounded(sessionItem),
  orders: t.ArrayUnbounded(
    t.ObjectClosed({
      ...shopperOrder.properties,
      disputed: t.Boolean(),
      lostAmount: t.Integer(),
      buyer: t.ObjectClosed({ name: t.String(), email: t.String() }),
      withdrawals: t.ArrayUnbounded(
        t.ObjectClosed({
          name: t.String(),
          email: t.String(),
          items: t.ArrayUnbounded(
            t.ObjectClosed({ orderItemId: uuid, quantity: t.Integer() }),
          ),
          receivedAt: t.Date(),
          handledAt: t.Nullable(t.Date()),
        }),
      ),
    }),
  ),
});
export type exported = UnwrapSchema<typeof exported>;

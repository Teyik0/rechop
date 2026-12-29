import type { UnwrapSchema } from "elysia";

import { LANGUAGE_CODES } from "../locales/model";
import { buyerEmail, shopperOrder } from "../orders/model";
import { t, uuid } from "../shared";
import {
  CHALLENGE,
  CODE_DIGITS,
  CODE_PURPOSES,
  IDENTITY_PROVIDERS,
  MAX_NAME_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  SESSION_VIAS,
  VERIFIER,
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

export const googleBody = t.ObjectClosed({
  challenge: t.String({
    pattern: CHALLENGE,
    description:
      "The base64url SHA-256 of a secret the page just drew and keeps in its tab (43 characters). Only the tab that holds the secret can turn what Google returns into a session.",
  }),
});
export type googleBody = UnwrapSchema<typeof googleBody>;

export const googleStarted = t.ObjectClosed({
  url: t.String({
    description:
      "Where to send the customer's tab, within a minute: it leads to Google, which shows the choice of the account.",
  }),
});

const ANY_OTHER = { additionalProperties: true };

export const googleStart = t.Object(
  { attempt: t.Optional(t.String()) },
  ANY_OTHER,
);

export const googleCallback = t.Object(
  {
    code: t.Optional(t.String()),
    error: t.Optional(t.String()),
    state: t.Optional(t.String()),
  },
  ANY_OTHER,
);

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
    t.ObjectClosed(
      {
        google: t.ObjectClosed({
          code: t.String({
            minLength: 1,
            maxLength: 4000,
            description:
              "What the home page of the site received after Google, in the fragment of its address (#rechop_google=). It works once, for a minute.",
          }),
          verifier: t.String({
            pattern: VERIFIER,
            description:
              "The secret whose SHA-256 started the sign-in (POST account/google), kept in the tab since.",
          }),
        }),
      },
      {
        description:
          "Sign in with what Google returned. The account of the email Google gives is opened when it has none, and Google is linked to it. An address Google does not manage itself (neither Gmail nor Google Workspace) needs a code the first time (EMAIL_CODE_REQUIRED).",
      },
    ),
  ],
  {
    description:
      "One of four ways in. Nothing in an answer says whether the email already had an account.",
  },
);
export type sessionBody = UnwrapSchema<typeof sessionBody>;

export const customer = t.ObjectClosed({
  id: uuid,
  email: t.String(),
  name: t.Nullable(t.String()),
  hasPassword: t.Boolean(),
  google: t.Boolean({
    description:
      "true when a Google account is linked: it opens this account alone.",
  }),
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

const exportedCart = t.ObjectClosed({
  storeId: uuid,
  storeName: t.String(),
  discountCode: t.Nullable(t.String()),
  updatedAt: t.Date(),
  items: t.ArrayUnbounded(
    t.ObjectClosed({
      variantId: uuid,
      productName: t.Nullable(t.String()),
      quantity: t.Integer(),
      addedBy: t.Nullable(t.String()),
      createdAt: t.Date(),
      choices: t.ArrayUnbounded(
        t.ObjectClosed({
          variantId: t.Nullable(uuid),
          productName: t.Nullable(t.String()),
          quantity: t.Integer(),
        }),
      ),
    }),
  ),
});

export const exported = t.ObjectClosed({
  exportedAt: t.Date(),
  merchant: t.String(),
  account: t.ObjectClosed({
    id: uuid,
    email: t.String(),
    name: t.Nullable(t.String()),
    hasPassword: t.Boolean(),
    google: t.Boolean(),
    customerSince: t.Date(),
    emailVerifiedAt: t.Date(),
  }),
  identities: t.ArrayUnbounded(
    t.ObjectClosed({
      provider: t.UnionEnum(IDENTITY_PROVIDERS),
      subject: t.String({
        description: "The id of the customer at this provider.",
      }),
      linkedAt: t.Date(),
    }),
  ),
  sessions: t.ArrayUnbounded(sessionItem),
  carts: t.ArrayUnbounded(exportedCart),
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

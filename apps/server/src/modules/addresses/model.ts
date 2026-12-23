import type { UnwrapSchema } from "elysia";

import { t, uuid } from "../shared";
import { country } from "../stores/model";

const language = t.String({
  pattern: "^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$",
  maxLength: 35,
  description: "Language of the answer, such as fr or en-GB.",
});
const session = t.String({
  ...uuid,
  description:
    "Your own UUID, the same from the first letter typed to the suggestion read, then a new one: Google bills them as one search.",
});

export const suggestionsBody = t.ObjectClosed({
  input: t.String({ minLength: 3, maxLength: 200 }),
  country,
  language,
  session,
});
export type suggestionsBody = UnwrapSchema<typeof suggestionsBody>;

export const suggestion = t.ObjectClosed({
  id: t.String(),
  main: t.String({ description: "The street, such as 12 Rue Mercière." }),
  secondary: t.String({ description: "Where it is, such as Lyon." }),
});
export type suggestion = UnwrapSchema<typeof suggestion>;

export const readBody = t.ObjectClosed({
  placeId: t.String({
    pattern: "^[A-Za-z0-9_-]+$",
    maxLength: 1000,
    description: "The id of a suggestion.",
  }),
  language,
  session,
});
export type readBody = UnwrapSchema<typeof readBody>;

export const address = t.ObjectClosed({
  line1: t.String({
    description: "Empty for a place without a street, such as a hamlet.",
  }),
  postalCode: t.String(),
  city: t.String(),
  region: t.String(),
});
export type address = UnwrapSchema<typeof address>;

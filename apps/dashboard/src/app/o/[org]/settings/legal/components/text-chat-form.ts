import * as LegalModel from "@rechop/server/modules/legal/model";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import { m } from "../../../../../../paraglide/messages";

const closed = { additionalProperties: false };

const textForm = t.Object(
  {
    replace: t.Array(
      t.Object(
        {
          find: t.String({
            minLength: 1,
            description:
              "A passage of the text, copied exactly: long enough to be found only once.",
          }),
          by: t.String({
            description: "What takes its place. Empty deletes the passage.",
          }),
        },
        closed,
      ),
      { minItems: 1 },
    ),
    text: {
      ...LegalModel.text,
      description:
        "The whole text, in place of the one in the form. Only for a text the user gave you, or a translation they asked for.",
    },
  },
  closed,
);
type TextForm = UnwrapSchema<typeof textForm>;

export const textFormTool = {
  name: "fill_legal_text",
  starter: {
    label: m.chat_start_text,
    prompt: m.chat_start_text_prompt,
  },
  description:
    "Edit the legal text open in the dashboard, the terms of sale or the privacy policy of the merchant in one language. It does not publish: the user reviews and publishes it. Call it once with {} to read the text the form holds, then send replace with only the passages to change, in the language of the text: the rest stays word for word. A line that starts with ## is a heading, an empty line starts a new paragraph. Change only what the user asked, with the facts they gave you: never invent a rule, a duration, a price or a provider, and never remove or shorten a right the law gives the customer (14 days to withdraw, the 2-year guarantee of conformity): say so instead. Then tell the user what changed, and that a lawyer should read the text before it is published, since no lawyer reviewed the draft.",
  schema: textForm,
};

export const editedText = (
  current: string,
  { replace = [], text = current }: Partial<TextForm>,
) => {
  let edited = text;
  for (const { by, find } of replace) {
    const at = edited.indexOf(find);
    const found = at !== -1;
    if (!found || at !== edited.lastIndexOf(find)) {
      throw new Error(
        `This passage is ${found ? "more than once" : "not"} in the text, so nothing changed: ${JSON.stringify(find)}. Copy ${found ? "a longer one" : "one exactly"} from the text, which the tool returns when called with {}.`,
      );
    }
    edited = edited.replace(find, () => by);
  }
  return edited;
};

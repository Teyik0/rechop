import { PLATFORM } from "@rechop/emails/src/_components/brand";
import TwoFactorReset, {
  twoFactorResetSubject,
} from "@rechop/emails/src/two-factor-reset";
import { sender } from "@rechop/server/lib/brand";
import { env } from "@rechop/server/lib/env";
import { log } from "evlog";
import { Resend } from "resend";

import { memberLanguage } from "../../locales/helpers/email-language";
import type * as PlatformModel from "../model";

const resend = new Resend(env.RESEND_API_KEY);

export const tellTwoFactorReset = async ({
  email,
  id,
}: Pick<PlatformModel.user, "email" | "id">) => {
  const language = await memberLanguage(id);
  const { error } = await resend.emails.send({
    from: sender(PLATFORM),
    to: [email],
    subject: twoFactorResetSubject(language),
    react: (
      <TwoFactorReset language={language} signInLink={env.DASHBOARD_URL} />
    ),
  });
  if (error) {
    log.error({
      action: "two_factor_reset_notice",
      userId: id,
      error: error.message,
    });
  }
  return !error;
};

import type { Language } from "@rechop/emails/src/_components/brand";
import { PLATFORM } from "@rechop/emails/src/_components/brand";
import Welcome, { welcomeSubject } from "@rechop/emails/src/welcome";
import { sender } from "@rechop/server/lib/brand";
import { env } from "@rechop/server/lib/env";
import { log } from "evlog";
import { Resend } from "resend";

const resend = new Resend(env.RESEND_API_KEY);

export async function sendWelcome(
  email: string,
  dashboardLink: string,
  storeName: string,
  language: Language,
) {
  const { error } = await resend.emails.send({
    from: sender(PLATFORM),
    to: [email],
    subject: welcomeSubject({ language, storeName }),
    react: (
      <Welcome
        dashboardLink={dashboardLink}
        language={language}
        storeName={storeName}
      />
    ),
  });
  if (error) {
    log.warn({
      message: "The welcome email was not sent",
      error: error.message,
    });
  }
}

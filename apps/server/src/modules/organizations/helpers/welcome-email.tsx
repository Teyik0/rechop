import Welcome from "@rechop/emails/src/welcome";
import { env } from "@rechop/server/lib/env";
import { log } from "evlog";
import { Resend } from "resend";

const resend = new Resend(env.RESEND_API_KEY);

export async function sendWelcome(email: string, storeName: string) {
  const { error } = await resend.emails.send({
    from: "Rechop <noreply@rechop.app>",
    to: [email],
    subject: `Rechop - ${storeName} est créée`,
    react: <Welcome dashboardLink={env.DASHBOARD_URL} storeName={storeName} />,
  });
  if (error) {
    log.warn({
      message: "The welcome email was not sent",
      error: error.message,
    });
  }
}

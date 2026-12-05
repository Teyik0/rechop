import { env } from "@spice-world/server/lib/env";
import { Resend } from "resend";

export const resend = env.RESEND_API_KEY
  ? new Resend(env.RESEND_API_KEY)
  : null;

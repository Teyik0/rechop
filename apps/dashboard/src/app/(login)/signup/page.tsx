import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { FieldError, FieldSeparator } from "@rechop/ui/components/field";
import { GoogleSignInForm } from "@rechop/ui/components/google-sign-in-form";
import { SignUpForm } from "@rechop/ui/components/sign-up-form";
import { Await, defineRoute } from "@teyik0/furin";
import { Link, useRouter } from "@teyik0/furin/link";
import { t } from "elysia";

import { AuthHeading } from "../../../components/auth-heading";
import { legalLink } from "../../../components/rechop-terms-label";
import { agentRequest, useAgentLink } from "../../../lib/agent-request";
import { authClient } from "../../../lib/api";
import { pageUrl } from "../../../lib/links";
import { signInFailure } from "../../../lib/sign-in";
import { m } from "../../../paraglide/messages";
import { getLocale } from "../../../paraglide/runtime";
import { WELCOME_PATH } from "./constants";

export const route = defineRoute("/(login)/signup/")
  .config({
    mode: "ssg",
    query: t.Object({ error: t.Optional(t.String()) }),
  })
  .requestLoader(({ query }) => ({ failure: query.error }))
  .head(() => ({ meta: [{ title: `${m.auth_signup_title()} — Rechop` }] }))
  .page(({ failure }) => (
    <>
      <AuthHeading title={m.auth_signup_heading()}>
        {m.auth_signup_intro()}
      </AuthHeading>
      <Await fallback={null} resolve={failure}>
        {(code) =>
          typeof code === "string" ? (
            <FieldError>{signInFailure(code)}</FieldError>
          ) : null
        }
      </Await>
      <SignUp />
    </>
  ));

function SignUp() {
  const { navigate } = useRouter();
  const agentLink = useAgentLink();
  return (
    <>
      <GoogleSignInForm
        action={async () => {
          const page = agentRequest();
          const { error } = await authClient.signIn.social({
            provider: "google",
            callbackURL: pageUrl(`${WELCOME_PATH}${page}`),
            errorCallbackURL: pageUrl(`/signup${page}`),
          });
          return error ? error.message || m.auth_google_failed() : undefined;
        }}
        locale={getLocale()}
      />
      <FieldSeparator>{m.auth_or()}</FieldSeparator>
      <SignUpForm
        action={async ({ email, name, password }) => {
          const page = agentRequest();
          const { error } = await authClient.signUp.email({
            email,
            name,
            password,
            callbackURL: pageUrl(`${WELCOME_PATH}${page}`),
          });
          if (error) {
            return error.message ?? m.auth_signup_failed();
          }
          await navigate(
            `/signup/verification?${new URLSearchParams([
              ["email", email],
              ...new URLSearchParams(page),
            ])}`,
          );
        }}
        locale={getLocale()}
        submitLabel={m.auth_signup_submit()}
      />
      <p className="text-muted-foreground text-sm">
        <ParaglideMessage
          markup={{
            link: ({ children }) => (
              <Link
                className="hover:text-foreground underline underline-offset-4"
                to={agentLink("/signin")}
              >
                {children}
              </Link>
            ),
          }}
          message={m.auth_signup_have_account}
        />
      </p>
      <p className="text-muted-foreground text-xs text-pretty">
        <ParaglideMessage
          markup={{
            privacy: legalLink("privacy"),
            terms: legalLink("terms"),
          }}
          message={m.auth_signup_legal}
        />
      </p>
    </>
  );
}

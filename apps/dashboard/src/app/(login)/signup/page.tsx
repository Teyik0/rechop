import { FieldError, FieldSeparator } from "@rechop/ui/components/field";
import { GoogleSignInForm } from "@rechop/ui/components/google-sign-in-form";
import { SignUpForm } from "@rechop/ui/components/sign-up-form";
import { Await, defineRoute } from "@teyik0/furin";
import { Link, useRouter } from "@teyik0/furin/link";
import { t } from "elysia";

import { AuthHeading } from "../../../components/auth-heading";
import { agentRequest, useAgentLink } from "../../../lib/agent-request";
import { authClient } from "../../../lib/api";
import { signInFailure } from "../../../lib/sign-in";
import { WELCOME_PATH } from "./constants";

export const route = defineRoute("/(login)/signup/")
  .config({
    mode: "ssg",
    query: t.Object({ error: t.Optional(t.String()) }),
  })
  .requestLoader(({ query }) => ({ failure: query.error }))
  .head(() => ({ meta: [{ title: "Open Your Store — Rechop" }] }))
  .page(({ failure }) => (
    <>
      <AuthHeading title="Open your store">
        Create your account, then name your store.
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
            callbackURL: `${window.location.origin}${WELCOME_PATH}${page}`,
            errorCallbackURL: `${window.location.origin}/signup${page}`,
          });
          return error
            ? error.message || "Google sign-in failed. Try again."
            : undefined;
        }}
      />
      <FieldSeparator>Or</FieldSeparator>
      <SignUpForm
        action={async ({ email, name, password }) => {
          const page = agentRequest();
          const { error } = await authClient.signUp.email({
            email,
            name,
            password,
            callbackURL: `${window.location.origin}${WELCOME_PATH}${page}`,
          });
          if (error) {
            return error.message ?? "Couldn’t create the account. Try again.";
          }
          await navigate(
            `/signup/verification?${new URLSearchParams([
              ["email", email],
              ...new URLSearchParams(page),
            ])}`,
          );
        }}
        submitLabel="Create Account"
      />
      <p className="text-muted-foreground text-sm">
        Already have an account?{" "}
        <Link
          className="hover:text-foreground underline underline-offset-4"
          to={agentLink("/signin")}
        >
          Sign in
        </Link>
      </p>
    </>
  );
}

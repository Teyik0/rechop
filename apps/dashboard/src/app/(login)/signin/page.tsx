import { FieldError, FieldSeparator } from "@rechop/ui/components/field";
import { Await, defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";

import { AuthHeading } from "../../../components/auth-heading";
import { useAgentLink } from "../../../lib/agent-request";
import { signInFailure } from "../../../lib/sign-in";
import { OtherMethods, SignIn } from "./components/sign-in";

export const route = defineRoute("/(login)/signin/")
  .config({
    mode: "ssg",
    query: t.Object({ error: t.Optional(t.String()) }),
  })
  .requestLoader(({ cookies, query }) => ({
    failure: query.error,
    lastEmail: cookies.get("lastEmail"),
    lastMethod: cookies.get("better-auth.last_used_login_method"),
  }))
  .head(() => ({ meta: [{ title: "Sign In — Rechop" }] }))
  .page(({ failure, lastEmail, lastMethod }) => (
    <>
      <AuthHeading title="Welcome back">
        Sign in to manage products, orders and customers.
      </AuthHeading>
      <Await fallback={null} resolve={failure}>
        {(code) =>
          typeof code === "string" ? (
            <FieldError>{signInFailure(code)}</FieldError>
          ) : null
        }
      </Await>
      <Await fallback={<SignIn />} resolve={lastEmail}>
        {(email) => (
          <SignIn defaultEmail={typeof email === "string" ? email : ""} />
        )}
      </Await>
      <FieldSeparator>Or</FieldSeparator>
      <Await fallback={<OtherMethods />} resolve={lastMethod}>
        {(method) => (
          <OtherMethods
            lastMethod={typeof method === "string" ? method : undefined}
          />
        )}
      </Await>
      <OpenYourStore />
    </>
  ));

function OpenYourStore() {
  const agentLink = useAgentLink();
  return (
    <p className="text-muted-foreground text-sm">
      New to Rechop?{" "}
      <Link
        className="hover:text-foreground underline underline-offset-4"
        to={agentLink("/signup")}
      >
        Open your store
      </Link>
    </p>
  );
}

import { FieldSeparator } from "@rechop/ui/components/field";
import { Await, defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";

import { AuthHeading } from "../../../components/auth-heading";
import { OtherMethods, SignIn } from "./components/sign-in";

export const route = defineRoute("/(login)/signin/")
  .config({ mode: "ssg" })
  .requestLoader(({ cookies }) => ({
    lastEmail: cookies.get("lastEmail"),
    lastMethod: cookies.get("better-auth.last_used_login_method"),
  }))
  .head(() => ({ meta: [{ title: "Sign In — Rechop" }] }))
  .page(({ lastEmail, lastMethod }) => (
    <>
      <AuthHeading title="Welcome back">
        Sign in to manage products, orders and customers.
      </AuthHeading>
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
      <p className="text-muted-foreground text-sm">
        New to Rechop?{" "}
        <Link
          className="hover:text-foreground underline underline-offset-4"
          to="/signup"
        >
          Open your store
        </Link>
      </p>
    </>
  ));

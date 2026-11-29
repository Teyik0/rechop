import { Badge } from "@spice-world/ui/components/badge";
import { Button } from "@spice-world/ui/components/button";
import { FieldError, FieldSeparator } from "@spice-world/ui/components/field";
import { GoogleSignInForm } from "@spice-world/ui/components/google-sign-in-form";
import { SignInForm } from "@spice-world/ui/components/sign-in-form";
import { Await, defineRoute } from "@teyik0/furin";
import { Link, useNavigate } from "@teyik0/furin/link";
import { FingerprintIcon, MailIcon } from "lucide-react";
import { Suspense, useState, useTransition } from "react";

import { AuthHeading } from "../../../components/auth-heading";
import { authClient } from "../../../lib/api";
import { requireAdmin } from "../../../lib/require-admin";

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export const route = defineRoute("/(login)/signin/")
  .config({ mode: "ssg" })
  .requestLoader(({ cookies }) => ({
    lastEmail: cookies.get("lastEmail"),
    lastMethod: cookies.get("better-auth.last_used_login_method"),
  }))
  .head(() => ({ meta: [{ title: "Sign In — Spice World" }] }))
  .page(({ lastEmail, lastMethod }) => (
    <>
      <AuthHeading title="Welcome back">
        Sign in to manage products, orders and customers.
      </AuthHeading>
      <Suspense fallback={<SignIn />}>
        <Await resolve={lastEmail}>
          {(email) => (
            <SignIn defaultEmail={typeof email === "string" ? email : ""} />
          )}
        </Await>
      </Suspense>
      <FieldSeparator>Or</FieldSeparator>
      <Suspense fallback={<OtherMethods />}>
        <Await resolve={lastMethod}>
          {(method) => (
            <OtherMethods
              lastMethod={typeof method === "string" ? method : undefined}
            />
          )}
        </Await>
      </Suspense>
    </>
  ));

function LastUsed({ show }: { show: boolean }) {
  return show ? (
    <Badge className="absolute right-2 rounded-md" variant="secondary">
      Last used
    </Badge>
  ) : null;
}

function OtherMethods({ lastMethod }: { lastMethod?: string }) {
  const navigate = useNavigate();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-col gap-3">
      <GoogleSignInForm
        action={async () => {
          const { error: failure } = await authClient.signIn.social({
            provider: "google",
            callbackURL: `${window.location.origin}/signin/continue`,
            errorCallbackURL: `${window.location.origin}/signin`,
          });
          return failure
            ? failure.message || "Google sign-in failed. Try again."
            : undefined;
        }}
        badge={<LastUsed show={lastMethod === "google"} />}
      />
      <Button
        className="relative"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const { error: failure } = await authClient.signIn.passkey();
            if (failure) {
              setError(failure.message ?? "Passkey sign-in failed. Try again.");
              return;
            }
            const denied = await requireAdmin();
            if (denied) {
              setError(denied);
              return;
            }
            await navigate({ to: "/" });
          })
        }
        variant="outline"
      >
        <FingerprintIcon data-icon="inline-start" />
        Sign In with a Passkey
        <LastUsed show={lastMethod === "passkey"} />
      </Button>
      <Button
        className="relative"
        nativeButton={false}
        render={<Link to="/signin/email" />}
        variant="outline"
      >
        <MailIcon data-icon="inline-start" />
        Email Me a Code or Link
        <LastUsed
          show={lastMethod === "email-otp" || lastMethod === "magic-link"}
        />
      </Button>
      {error ? <FieldError>{error}</FieldError> : null}
    </div>
  );
}

function SignIn({ defaultEmail }: { defaultEmail?: string }) {
  const navigate = useNavigate();
  return (
    <SignInForm
      action={async ({ email, password, rememberMe }) => {
        const { data, error } = await authClient.signIn.email({
          email,
          password,
          rememberMe,
        });
        if (error) {
          return error.message ?? "Sign in failed. Try again.";
        }
        await (rememberMe
          ? cookieStore.set({
              name: "lastEmail",
              value: email,
              expires: Date.now() + YEAR_MS,
            })
          : cookieStore.delete("lastEmail"));
        if ("twoFactorRedirect" in data && data.twoFactorRedirect) {
          await navigate({ to: "/two-factor" });
          return;
        }
        const denied = await requireAdmin();
        if (denied) {
          return denied;
        }
        await navigate({ to: "/" });
      }}
      defaultEmail={defaultEmail}
      forgotPassword={
        <Link
          className="text-muted-foreground hover:text-foreground ml-auto text-sm underline-offset-4 hover:underline"
          to="/forgot-password"
        >
          Forgot your password?
        </Link>
      }
    />
  );
}

import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import { FieldError } from "@rechop/ui/components/field";
import { GoogleSignInForm } from "@rechop/ui/components/google-sign-in-form";
import { SignInForm } from "@rechop/ui/components/sign-in-form";
import { Link, useRouter } from "@teyik0/furin/link";
import { FingerprintIcon, MailIcon } from "lucide-react";
import { useState, useTransition } from "react";

import { useAgentLink, useAgentRequest } from "../../../../lib/agent-request";
import { authClient } from "../../../../lib/api";
import { finishSignIn } from "../../../../lib/sign-in";
import { YEAR_MS } from "../constants";

function LastUsed({ show }: { show: boolean }) {
  return show ? (
    <Badge className="absolute right-2 rounded-md" variant="secondary">
      Last used
    </Badge>
  ) : null;
}

export function OtherMethods({
  invitation,
  lastMethod,
}: {
  invitation?: string;
  lastMethod?: string;
}) {
  const router = useRouter();
  const request = useAgentRequest();
  const agentLink = useAgentLink();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-col gap-3">
      <GoogleSignInForm
        action={async () => {
          const { error: failure } = await authClient.signIn.social({
            provider: "google",
            callbackURL: `${window.location.origin}${invitation ?? `/signin/continue${window.location.search}`}`,
            errorCallbackURL: `${window.location.origin}${invitation ?? `/signin${request}`}`,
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
            const { data, error: failure } = await authClient.signIn.passkey();
            if (failure) {
              setError(failure.message ?? "Passkey sign-in failed. Try again.");
              return;
            }
            setError(await finishSignIn(router.navigate, data, invitation));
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
        render={
          invitation ? (
            <Link search={{ returnTo: invitation }} to="/signin/email" />
          ) : (
            <Link to={agentLink("/signin/email")} />
          )
        }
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

const callbackOf = (invitation: string | undefined, request: string) => {
  if (invitation) {
    return `${window.location.origin}${invitation}`;
  }
  return request
    ? `${window.location.origin}/signin/continue${request}`
    : undefined;
};

const FORGOT_PASSWORD =
  "text-muted-foreground hover:text-foreground ml-auto text-sm underline-offset-4 hover:underline";

export function SignIn({
  defaultEmail,
  invitation,
}: {
  defaultEmail?: string;
  invitation?: string;
}) {
  const router = useRouter();
  const request = useAgentRequest();
  const agentLink = useAgentLink();
  return (
    <SignInForm
      action={async ({ email, password, rememberMe }) => {
        const { data, error } = await authClient.signIn.email({
          email,
          password,
          rememberMe,
          callbackURL: callbackOf(invitation, request),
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
        return await finishSignIn(router.navigate, data, invitation);
      }}
      defaultEmail={defaultEmail}
      forgotPassword={
        invitation ? (
          <Link
            className={FORGOT_PASSWORD}
            search={{ returnTo: invitation }}
            to="/forgot-password"
          >
            Forgot your password?
          </Link>
        ) : (
          <Link className={FORGOT_PASSWORD} to={agentLink("/forgot-password")}>
            Forgot your password?
          </Link>
        )
      }
    />
  );
}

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
import { pageUrl } from "../../../../lib/links";
import { passkeyFailure } from "../../../../lib/passkey-failure";
import { finishSignIn } from "../../../../lib/sign-in";
import { m } from "../../../../paraglide/messages";
import { getLocale } from "../../../../paraglide/runtime";
import { YEAR_MS } from "../constants";

function LastUsed({ show }: { show: boolean }) {
  return show ? (
    <Badge className="absolute right-2 rounded-md" variant="secondary">
      {m.auth_last_used()}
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
            callbackURL: pageUrl(
              invitation ?? `/signin/continue${window.location.search}`,
            ),
            errorCallbackURL: pageUrl(invitation ?? `/signin${request}`),
          });
          return failure
            ? failure.message || m.auth_google_failed()
            : undefined;
        }}
        badge={<LastUsed show={lastMethod === "google"} />}
        locale={getLocale()}
      />
      <Button
        className="relative"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const { data, error: failure } = await authClient.signIn.passkey();
            if (failure) {
              setError(passkeyFailure(failure, m.auth_passkey_failed()));
              return;
            }
            setError(await finishSignIn(router.navigate, data, invitation));
          })
        }
        variant="outline"
      >
        <FingerprintIcon data-icon="inline-start" />
        {m.auth_passkey()}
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
        {m.auth_email_method()}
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
    return pageUrl(invitation);
  }
  return request ? pageUrl(`/signin/continue${request}`) : undefined;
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
          return error.message ?? m.auth_signin_failed();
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
            {m.auth_forgot_link()}
          </Link>
        ) : (
          <Link className={FORGOT_PASSWORD} to={agentLink("/forgot-password")}>
            {m.auth_forgot_link()}
          </Link>
        )
      }
      locale={getLocale()}
    />
  );
}

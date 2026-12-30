import { FieldSeparator } from "@rechop/ui/components/field";
import { GoogleSignInForm } from "@rechop/ui/components/google-sign-in-form";
import { useRouter } from "@teyik0/furin/link";
import { useEffect } from "react";

import { accountError, returnPath } from "../lib/sign-in";
import { m } from "../paraglide/messages";
import { getLocale } from "../paraglide/runtime";
import { CodeForm, Refusal } from "./code-form";
import { useShopper } from "./shopper";

export const useEntered = () => {
  const { customer } = useShopper();
  const { navigate } = useRouter();
  const entered = Boolean(customer);
  useEffect(() => {
    if (entered) {
      navigate(returnPath(), { replace: true });
    }
  }, [entered, navigate]);
  return entered;
};

export const useGoogleLink = () => {
  const { googleError } = useShopper();
  return googleError && "codeId" in googleError ? googleError : undefined;
};

export function GoogleEntry() {
  const { googleError, googleOffered, rechop, setGoogleInline } = useShopper();
  useEffect(() => {
    setGoogleInline(true);
    return () => setGoogleInline(false);
  }, [setGoogleInline]);
  return (
    <>
      <Refusal>{googleError ? accountError(googleError) : null}</Refusal>
      {googleOffered ? (
        <>
          <GoogleSignInForm
            action={async () => {
              const { error } = await rechop.account.signInWithGoogle({
                locale: getLocale(),
              });
              return error ? accountError(error) : undefined;
            }}
            locale={getLocale() === "fr" ? "fr" : "en"}
          />
          <FieldSeparator>{m.auth_or()}</FieldSeparator>
        </>
      ) : null}
    </>
  );
}

export function GoogleLink({
  email,
  onBack,
}: {
  email: string;
  onBack: () => void;
}) {
  const { rechop, setGoogleInline } = useShopper();
  useEffect(() => {
    setGoogleInline(true);
    return () => setGoogleInline(false);
  }, [setGoogleInline]);
  return (
    <>
      <header>
        <h2>{m.auth_google_link_title()}</h2>
        <p>{accountError({ code: "EMAIL_CODE_REQUIRED" })}</p>
      </header>
      <CodeForm
        email={email}
        onBack={onBack}
        submit={m.auth_google_link_submit()}
        verify={async ({ code }) => {
          const { error } = await rechop.account.signIn({ email, code });
          return error ? accountError(error) : undefined;
        }}
      />
    </>
  );
}

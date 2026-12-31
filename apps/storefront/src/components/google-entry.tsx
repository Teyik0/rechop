import { useRouter } from "@teyik0/furin/link";
import { LoaderCircleIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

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
          <GoogleForm
            action={async () => {
              const { error } = await rechop.account.signInWithGoogle({
                locale: getLocale(),
              });
              return error ? accountError(error) : undefined;
            }}
          />
          <div className="text-label relative -my-2 h-5 uppercase">
            <div className="bg-line absolute inset-x-0 top-1/2 h-px" />
            <span className="bg-soft text-mute relative mx-auto block w-fit px-2">
              {m.auth_or()}
            </span>
          </div>
        </>
      ) : null}
    </>
  );
}

function GoogleForm({ action }: { action: () => Promise<string | undefined> }) {
  const [error, setError] = useState<string>();
  return (
    <form
      action={async () => setError(await action())}
      className="flex flex-col gap-3"
    >
      <GoogleButton />
      {error ? (
        <div className="text-ember text-sm" role="alert">
          {error}
        </div>
      ) : null}
    </form>
  );
}

function GoogleButton() {
  const { pending } = useFormStatus();
  return (
    <button
      className="border-line bg-soft text-label hover:bg-ink/6 focus-visible:border-ink focus-visible:ring-ink/50 relative inline-flex h-11 shrink-0 items-center justify-center gap-1.5 border pr-2.5 pl-2 whitespace-nowrap uppercase transition-all outline-none select-none focus-visible:ring-3 active:translate-y-px disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0"
      disabled={pending}
      type="submit"
    >
      {pending ? (
        <LoaderCircleIcon
          aria-label={m.catalog_loading()}
          className="animate-spin"
          role="status"
        />
      ) : null}
      <svg
        aria-hidden="true"
        data-icon="inline-start"
        viewBox="0 0 256 262"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M255.878 133.451c0-10.734-.871-18.567-2.756-26.69H130.55v48.448h71.947c-1.45 12.04-9.283 30.172-26.69 42.356l-.244 1.622l38.755 30.023l2.685.268c24.659-22.774 38.875-56.282 38.875-96.027"
          fill="#4285F4"
        />
        <path
          d="M130.55 261.1c35.248 0 64.839-11.605 86.453-31.622l-41.196-31.913c-11.024 7.688-25.82 13.055-45.257 13.055c-34.523 0-63.824-22.773-74.269-54.25l-1.531.13l-40.298 31.187l-.527 1.465C35.393 231.798 79.49 261.1 130.55 261.1"
          fill="#34A853"
        />
        <path
          d="M56.281 156.37c-2.756-8.123-4.351-16.827-4.351-25.82c0-8.994 1.595-17.697 4.206-25.82l-.073-1.73L15.26 71.312l-1.335.635C5.077 89.644 0 109.517 0 130.55s5.077 40.905 13.925 58.602z"
          fill="#FBBC05"
        />
        <path
          d="M130.55 50.479c24.514 0 41.05 10.589 50.479 19.438l36.844-35.974C195.245 12.91 165.798 0 130.55 0C79.49 0 35.393 29.301 13.925 71.947l42.211 32.783c10.59-31.477 39.891-54.251 74.414-54.251"
          fill="#EB4335"
        />
      </svg>
      {m.auth_google()}
    </button>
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

import type { ErrorComponentProps } from "@tanstack/react-router";
import { Link, useRouteContext, useRouter } from "@tanstack/react-router";

import { textsOf } from "../lib/texts";

const useTexts = () => {
  const { locale } = useRouteContext({ strict: false });
  return textsOf(locale ?? "fr");
};

export function NotFound() {
  const texts = useTexts();
  return (
    <section className="mx-auto grid max-w-xl gap-4 px-5 py-24 text-center">
      <h1 className="text-4xl">{texts.notFound}</h1>
      <Link className="link" params={{ locale: undefined }} to="/{-$locale}">
        {texts.backHome}
      </Link>
    </section>
  );
}

export function Oops({ error }: ErrorComponentProps) {
  const texts = useTexts();
  const router = useRouter();
  return (
    <section className="mx-auto grid max-w-xl gap-4 px-5 py-24 text-center">
      <h1 className="text-4xl">{texts.failed}</h1>
      <p className="text-mute text-sm">
        {error instanceof Error ? error.message : String(error)}
      </p>
      <button
        className="button mx-auto"
        onClick={() => router.invalidate()}
        type="button"
      >
        {texts.retry}
      </button>
    </section>
  );
}

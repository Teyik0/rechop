import { Spinner } from "@rechop/ui/components/spinner";
import { defineRoute } from "@teyik0/furin";
import { Link, useNavigate } from "@teyik0/furin/link";
import { useEffect, useState } from "react";

import { AuthHeading } from "../../../../components/auth-heading";
import { landingPath } from "../../../../lib/api";

export const route = defineRoute("/(login)/signin/continue/")
  .config({ mode: "ssg" })
  .head(() => ({ meta: [{ title: "Signing In — Rechop" }] }))
  .page(() => <Continue />);

function Continue() {
  const navigate = useNavigate();
  const [denied, setDenied] = useState<string>();

  useEffect(() => {
    const check = async () => {
      try {
        const landing = await landingPath();
        if ("error" in landing) {
          setDenied(landing.error);
          return;
        }
        await navigate({ to: landing.path, replace: true });
      } catch {
        setDenied("We couldn’t check your account. Sign in again.");
      }
    };
    check();
  }, [navigate]);

  return denied ? (
    <>
      <AuthHeading title="No access">{denied}</AuthHeading>
      <Link
        className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
        to="/signin"
      >
        Back to Sign In
      </Link>
    </>
  ) : (
    <AuthHeading title="Signing you in…">
      <span className="inline-flex items-center gap-2">
        <Spinner />
        Checking your account.
      </span>
    </AuthHeading>
  );
}

import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { LAUNCH_PLAN } from "@rechop/server/modules/stores/constants";
import { Button } from "@rechop/ui/components/button";
import { CheckIcon, CopyIcon, SparklesIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Link } from "../../../components/link";
import { EXAMPLE_COPY, EXAMPLE_GUIDE } from "../../../lib/example-site";
import { m } from "../../../paraglide/messages";
import type { storeLaunch } from "./open-your-store";

const LINK = "text-foreground underline underline-offset-2";

function Download({ children, href }: { children: ReactNode; href: string }) {
  return (
    <a className={LINK} href={href} rel="noopener" target="_blank">
      {children}
    </a>
  );
}

export function AiInstructions({
  mcpUrl,
  store,
}: {
  mcpUrl: string;
  store: storeLaunch;
}) {
  const [copied, setCopied] = useState(false);
  const shown = useRef<HTMLPreElement>(null);
  const text = m.home_ai_prompt({
    copy: EXAMPLE_COPY,
    guide: EXAMPLE_GUIDE,
    handle: store.handle,
    mcpUrl,
    name: store.name,
    storeId: store.id,
  });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      if (shown.current) {
        getSelection()?.selectAllChildren(shown.current);
        shown.current.focus();
      }
      toast.error(m.account_connect_copy_failed());
    }
  };

  return (
    <div className="bg-primary/10 flex gap-3 border-b p-4">
      <span className="bg-primary text-primary-foreground grid size-8 shrink-0 place-items-center rounded-lg">
        <SparklesIcon aria-hidden="true" className="size-4" />
      </span>
      <div className="grid min-w-0 flex-1 gap-2">
        <h3 className="text-sm font-semibold">{m.home_ai_title()}</h3>
        <p className="text-muted-foreground text-xs">
          <ParaglideMessage
            inputs={{ name: store.name }}
            markup={{
              chatgpt: ({ children }) => (
                <Download href="https://chatgpt.com/download">
                  {children}
                </Download>
              ),
              claude: ({ children }) => (
                <Download href="https://claude.com/download">
                  {children}
                </Download>
              ),
            }}
            message={m.home_ai_hint}
          />{" "}
          {m.home_ai_plans()}
        </p>
        <pre
          aria-label={m.home_ai_text()}
          className="bg-card max-h-24 overflow-auto rounded-md border px-3 py-2 font-mono text-xs whitespace-pre-wrap"
          ref={shown}
          role="region"
          tabIndex={-1}
          translate="no"
        >
          {text}
        </pre>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button onClick={copy} variant={copied ? "outline" : "default"}>
            {copied ? <CheckIcon /> : <CopyIcon />}
            {copied ? m.home_ai_copied() : m.home_ai_copy()}
          </Button>
          <p className="text-muted-foreground min-w-0 flex-1 basis-64 text-xs">
            <ParaglideMessage
              markup={{
                connect: ({ children }) => (
                  <Link
                    className={LINK}
                    search={{ tab: "sessions" }}
                    to="/account"
                  >
                    {children}
                  </Link>
                ),
                domain: ({ children }) => (
                  <Link className={LINK} to={LAUNCH_PLAN.SITE.screen}>
                    {children}
                  </Link>
                ),
              }}
              message={m.home_ai_elsewhere}
            />
          </p>
        </div>
        <p aria-live="polite" className="sr-only">
          {copied ? m.home_ai_copied() : null}
        </p>
      </div>
    </div>
  );
}

import { Button } from "@rechop/ui/components/button";
import { SubmitButton } from "@rechop/ui/components/form";

import { m } from "../paraglide/messages";

export const ON_DARK =
  "text-background hover:bg-background/15 hover:text-background dark:hover:bg-background/15 aria-expanded:bg-background/15 aria-expanded:text-background";

export function UnsavedBar({
  creating,
  onDiscard,
}: {
  creating?: { action: string; title: string };
  onDiscard?: () => void;
}) {
  const text = creating?.title ?? m.common_unsaved();
  return (
    <div
      aria-label={text}
      className="bg-foreground text-background fixed inset-x-0 bottom-6 z-20 mx-auto flex w-fit max-w-[calc(100vw-2rem)] items-center gap-1 rounded-xl p-1.5 pl-4 shadow-lg"
      role="region"
    >
      <span className="mr-2 min-w-0 truncate text-sm font-medium">{text}</span>
      {onDiscard ? (
        <Button
          className={ON_DARK}
          onClick={onDiscard}
          size="sm"
          type="button"
          variant="ghost"
        >
          {m.common_discard()}
        </Button>
      ) : null}
      <SubmitButton
        className="bg-background text-foreground hover:bg-background/90"
        size="sm"
      >
        {creating?.action ?? m.common_save()}
      </SubmitButton>
    </div>
  );
}

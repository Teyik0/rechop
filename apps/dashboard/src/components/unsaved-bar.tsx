import { Button } from "@rechop/ui/components/button";
import { SubmitButton } from "@rechop/ui/components/form";

export const ON_DARK =
  "text-background hover:bg-background/15 hover:text-background dark:hover:bg-background/15 aria-expanded:bg-background/15 aria-expanded:text-background";

export function UnsavedBar({
  creating,
  noun,
  onDiscard,
}: {
  creating: boolean;
  noun: string;
  onDiscard?: () => void;
}) {
  const text = creating ? `New ${noun.toLowerCase()}` : "Unsaved changes";
  return (
    <div
      aria-label={text}
      className="bg-foreground text-background fixed inset-x-0 bottom-6 z-20 mx-auto flex w-fit items-center gap-1 rounded-xl p-1.5 pl-4 shadow-lg"
      role="region"
    >
      <span className="mr-2 text-sm font-medium whitespace-nowrap">{text}</span>
      {onDiscard ? (
        <Button
          className={ON_DARK}
          onClick={onDiscard}
          size="sm"
          type="button"
          variant="ghost"
        >
          Discard
        </Button>
      ) : null}
      <SubmitButton
        className="bg-background text-foreground hover:bg-background/90"
        size="sm"
      >
        {creating ? `Create ${noun}` : "Save"}
      </SubmitButton>
    </div>
  );
}

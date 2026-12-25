import { Button } from "@rechop/ui/components/button";

import { formatCount } from "../../../lib/format";

export const FilterButton = ({
  active,
  label,
  onClick,
  total,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  total: number;
}) => (
  <Button
    aria-pressed={active}
    className="aria-pressed:border-primary aria-pressed:bg-primary/15 dark:aria-pressed:border-primary dark:aria-pressed:bg-primary/20"
    onClick={onClick}
    variant="outline"
  >
    {label}
    <span className="text-muted-foreground font-normal tabular-nums">
      {formatCount(total)}
    </span>
  </Button>
);

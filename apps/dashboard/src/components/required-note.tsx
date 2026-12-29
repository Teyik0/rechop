import { m } from "../paraglide/messages";

export function RequiredNote() {
  return <p className="text-muted-foreground text-xs">{m.common_required()}</p>;
}

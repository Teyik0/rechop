import { Input as InputPrimitive } from "@base-ui/react/input";
import type { ComponentProps } from "react";

import { field } from "../../lib/styles";

export function Input({ className = "", ...props }: ComponentProps<"input">) {
  return (
    <InputPrimitive
      className={`${field} aria-invalid:border-ember focus-visible:border-ink w-full transition-colors outline-none disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
      data-slot="input"
      {...props}
    />
  );
}

import type { SVGProps } from "react";

export const Logo = (props: SVGProps<SVGSVGElement>) => (
  <svg aria-hidden="true" viewBox="0 0 32 32" {...props}>
    <rect fill="#0d0906" height="32" rx="8" width="32" />
    <path
      d="M11.5 23V9h5.5a4 4 0 0 1 0 8h-5.5m5.5 0 4 6"
      fill="none"
      stroke="#f2b64c"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2.6"
    />
  </svg>
);

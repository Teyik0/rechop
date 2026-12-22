export function Logo() {
  return (
    <span className="flex items-center gap-2.5" translate="no">
      <svg aria-hidden="true" className="size-8" viewBox="0 0 32 32">
        <rect fill="#f2b64c" height="32" rx="8" width="32" />
        <path
          d="M12.2 23.4V9.2h4.9a4.2 4.2 0 0 1 0 8.4h-4.9m5 0 4.2 5.8"
          fill="none"
          stroke="#1f1915"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="3.1"
        />
      </svg>
      <span className="text-xl font-extrabold tracking-[-0.03em]">Rechop</span>
    </span>
  );
}

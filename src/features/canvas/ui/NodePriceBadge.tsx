type NodePriceBadgeProps = {
  label: string;
  title?: string;
};

export function NodePriceBadge({ label, title }: NodePriceBadgeProps) {
  return (
    <span
      title={title ? `${label} · ${title}` : label}
      className="mr-1 min-w-0 truncate text-[11px] leading-none font-normal tabular-nums text-[rgba(15,23,42,0.68)] dark:text-white/55"
    >
      {label}
    </span>
  );
}


import { formatUsd } from "@/lib/utils/formatters.ts";
import { cn } from "@/lib/utils/cn.ts";

export interface CurrencyDisplayProps {
  amountUsd: number | string | null | undefined;
  suffix?: string;
  compactWhole?: boolean;
  className?: string;
}

export function CurrencyDisplay({
  amountUsd,
  suffix,
  compactWhole = false,
  className,
}: CurrencyDisplayProps) {
  const formatted = formatUsd(amountUsd, { compactWhole });

  return (
    <span className={cn("font-mono tabular-nums", className)}>
      {formatted}
      {suffix ? (
        <span className="ml-0.5 text-[11px] font-normal text-foreground-secondary">
          {suffix}
        </span>
      ) : null}
    </span>
  );
}

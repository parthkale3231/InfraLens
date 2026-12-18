import { CheckCircle2, Circle } from "lucide-react";
import { cn } from "@/lib/utils/cn.ts";

export interface PasswordRequirementsProps {
  id: string;
  password: string;
}

export function PasswordRequirements({ id, password }: PasswordRequirementsProps) {
  const length = password.length;
  const meetsMin = length >= 12;
  const withinMax = length <= 128;
  const meetsAll = meetsMin && withinMax;

  return (
    <div
      id={id}
      className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2 text-[12px]"
    >
      <div className="flex items-center gap-2">
        {meetsAll ? (
          <CheckCircle2
            aria-hidden="true"
            className="h-3.5 w-3.5 shrink-0 text-success"
          />
        ) : (
          <Circle
            aria-hidden="true"
            className={cn(
              "h-3.5 w-3.5 shrink-0",
              withinMax ? "text-muted" : "text-danger",
            )}
          />
        )}
        <span
          className={cn(
            meetsAll
              ? "font-medium text-success"
              : !withinMax
                ? "font-medium text-danger"
                : "text-foreground-secondary",
          )}
        >
          12–128 characters required
        </span>
      </div>

      <span className="font-mono text-[11px] text-muted">{length}/128</span>
    </div>
  );
}

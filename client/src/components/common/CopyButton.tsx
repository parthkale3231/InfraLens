import { Check, Copy } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils/cn.ts";

export interface CopyButtonProps {
  value: string;
  label?: string;
  displayText?: string;
  className?: string;
}

export function CopyButton({
  value,
  label = "Copy identifier",
  displayText,
  className,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
      timeoutRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 1500);
    } catch {
      setCopied(false);
    }
  }, [value]);

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={copied ? `Copied ${label}` : label}
      title={copied ? "Copied" : label}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border border-border-subtle bg-elevated/70 px-2 py-1 text-[11px] font-mono text-foreground-secondary transition-colors hover:border-border hover:bg-elevated hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer",
        className,
      )}
    >
      {displayText ? <span>{displayText}</span> : null}
      {copied ? (
        <Check aria-hidden="true" className="h-3 w-3 text-success" />
      ) : (
        <Copy aria-hidden="true" className="h-3 w-3" />
      )}
      <span className="sr-only" aria-live="polite">
        {copied ? "Copied to clipboard" : ""}
      </span>
    </button>
  );
}

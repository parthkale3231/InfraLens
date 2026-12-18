import { Eye, EyeOff } from "lucide-react";
import { forwardRef, useState, type InputHTMLAttributes } from "react";
import { Input } from "@/components/ui/Input.tsx";
import { Label } from "@/components/ui/Label.tsx";
import { cn } from "@/lib/utils/cn.ts";

export interface PasswordFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type"
> {
  id: string;
  label: string;
  error?: string;
  hintId?: string;
  toggleTestId?: string;
}

export const PasswordField = forwardRef<HTMLInputElement, PasswordFieldProps>(
  function PasswordField(
    { id, label, error, hintId, toggleTestId, className, disabled, ...inputProps },
    ref,
  ) {
    const [visible, setVisible] = useState(false);
    const errorId = error ? `${id}-error` : undefined;
    const describedBy =
      [hintId, errorId].filter((value): value is string => Boolean(value)).join(" ") ||
      undefined;

    return (
      <div className="space-y-1.5">
        <Label htmlFor={id} className="block text-[13px] text-foreground">
          {label}
        </Label>
        <div className="relative">
          <Input
            ref={ref}
            id={id}
            type={visible ? "text" : "password"}
            disabled={disabled}
            aria-invalid={error ? "true" : undefined}
            aria-describedby={describedBy}
            className={cn(
              "h-11 pr-11 text-[14px]",
              error && "border-danger focus-visible:outline-danger",
              className,
            )}
            {...inputProps}
          />
          <button
            type="button"
            disabled={disabled}
            onClick={() => setVisible((prev) => !prev)}
            aria-label={
              visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`
            }
            aria-pressed={visible}
            data-testid={toggleTestId}
            className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-foreground-secondary transition-colors hover:bg-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 cursor-pointer"
          >
            {visible ? (
              <EyeOff aria-hidden="true" className="h-4 w-4" />
            ) : (
              <Eye aria-hidden="true" className="h-4 w-4" />
            )}
          </button>
        </div>
        {error && (
          <p id={errorId} className="text-[12px] font-medium text-danger">
            {error}
          </p>
        )}
      </div>
    );
  },
);

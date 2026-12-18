import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useForm } from "react-hook-form";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/Button.tsx";
import { Input } from "@/components/ui/Input.tsx";
import { Label } from "@/components/ui/Label.tsx";
import { ApiClientError, isAbortError } from "@/lib/api/client.ts";
import { cn } from "@/lib/utils/cn.ts";
import { useLogin } from "../hooks/useLogin.ts";
import { loginSchema, resolveSafeAuthRedirect, type LoginInput } from "../types/auth.ts";
import { PasswordField } from "./PasswordField.tsx";

function mapLoginError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.isNetworkError) {
      return "Unable to reach the InfraLens server. Check your connection and try again.";
    }
    if (error.statusCode === 429 || error.code === "RATE_LIMIT_EXCEEDED") {
      return "Too many sign-in attempts. Please wait a few minutes and try again.";
    }
    if (error.statusCode === 401 || error.code === "INVALID_CREDENTIALS") {
      return "Invalid email or password.";
    }
    if (error.statusCode >= 500) {
      return "Unable to complete sign-in due to a server error. Please try again shortly.";
    }
    return error.message;
  }

  return "Unable to complete sign-in. Please try again.";
}

export function LoginForm() {
  const loginMutation = useLogin();
  const navigate = useNavigate();
  const location = useLocation();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const alertRef = useRef<HTMLDivElement | null>(null);
  const submitLockRef = useRef(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    mode: "onSubmit",
    defaultValues: {
      email: "",
      password: "",
    },
  });

  useEffect(() => {
    if (submitError) {
      alertRef.current?.focus();
    }
  }, [submitError]);

  const isBusy = isSubmitting || loginMutation.isPending;

  const onSubmit = async (values: LoginInput) => {
    setSubmitError(null);

    try {
      await loginMutation.mutateAsync(values);
      const from = (location.state as { from?: unknown } | null)?.from;
      const target = resolveSafeAuthRedirect(from);
      void navigate(target, { replace: true });
    } catch (error: unknown) {
      if (isAbortError(error)) {
        return;
      }
      setSubmitError(mapLoginError(error));
    } finally {
      submitLockRef.current = false;
    }
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (submitLockRef.current || loginMutation.isPending) {
      event.preventDefault();
      return;
    }
    submitLockRef.current = true;
    void handleSubmit(onSubmit, () => {
      submitLockRef.current = false;
    })(event);
  };

  return (
    <form noValidate onSubmit={handleFormSubmit} className="space-y-4">
      {submitError && (
        <div
          ref={alertRef}
          role="alert"
          aria-live="assertive"
          tabIndex={-1}
          data-testid="login-submit-error"
          className="flex items-start gap-2.5 rounded-lg border border-danger-border bg-danger-soft/50 px-3.5 py-2.5 text-[13px] text-danger focus:outline-none"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 leading-snug">{submitError}</span>
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="login-email" className="block text-[13px] text-foreground">
          Email address
        </Label>
        <Input
          id="login-email"
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          disabled={isBusy}
          aria-invalid={errors.email ? "true" : undefined}
          aria-describedby={errors.email ? "login-email-error" : undefined}
          className={cn(
            "h-11 text-[14px]",
            errors.email && "border-danger focus-visible:outline-danger",
          )}
          {...register("email")}
        />
        {errors.email && (
          <p id="login-email-error" className="text-[12px] font-medium text-danger">
            {errors.email.message}
          </p>
        )}
      </div>

      <PasswordField
        id="login-password"
        label="Password"
        autoComplete="current-password"
        placeholder="Enter your password"
        disabled={isBusy}
        error={errors.password?.message}
        toggleTestId="login-password-toggle"
        {...register("password")}
      />

      <Button
        type="submit"
        variant="primary"
        size="lg"
        loading={isBusy}
        className="mt-2 h-11 w-full text-[14px] font-semibold"
        data-testid="login-submit-button"
      >
        {isBusy ? "Signing in..." : "Sign in"}
      </Button>
    </form>
  );
}

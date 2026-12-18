import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/Button.tsx";
import { Input } from "@/components/ui/Input.tsx";
import { Label } from "@/components/ui/Label.tsx";
import { ApiClientError, isAbortError } from "@/lib/api/client.ts";
import { cn } from "@/lib/utils/cn.ts";
import { useRegister } from "../hooks/useRegister.ts";
import {
  registerFormSchema,
  resolveSafeAuthRedirect,
  type RegisterFormInput,
} from "../types/auth.ts";
import { PasswordField } from "./PasswordField.tsx";
import { PasswordRequirements } from "./PasswordRequirements.tsx";

function mapRegisterError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.isNetworkError) {
      return "Unable to reach the InfraLens server. Check your connection and try again.";
    }
    if (error.statusCode === 429 || error.code === "RATE_LIMIT_EXCEEDED") {
      return "Too many registration attempts. Please wait a few minutes and try again.";
    }
    if (error.statusCode === 409 || error.code === "EMAIL_ALREADY_EXISTS") {
      return "An account with this email already exists.";
    }
    if (error.statusCode >= 500) {
      return "Unable to create your account due to a server error. Please try again shortly.";
    }
    return error.message;
  }

  return "Unable to create your account. Please try again.";
}

export function RegisterForm() {
  const registerMutation = useRegister();
  const navigate = useNavigate();
  const location = useLocation();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const alertRef = useRef<HTMLDivElement | null>(null);
  const submitLockRef = useRef(false);

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormInput>({
    resolver: zodResolver(registerFormSchema),
    mode: "onSubmit",
    defaultValues: {
      name: "",
      email: "",
      password: "",
      confirmPassword: "",
    },
  });

  const watchedPassword = useWatch({
    control,
    name: "password",
    defaultValue: "",
  });

  useEffect(() => {
    if (submitError) {
      alertRef.current?.focus();
    }
  }, [submitError]);

  const isBusy = isSubmitting || registerMutation.isPending;

  const onSubmit = async (values: RegisterFormInput) => {
    setSubmitError(null);

    try {
      await registerMutation.mutateAsync({
        name: values.name,
        email: values.email,
        password: values.password,
      });

      const from = (location.state as { from?: unknown } | null)?.from;
      const target = resolveSafeAuthRedirect(from);
      void navigate(target, { replace: true });
    } catch (error: unknown) {
      if (isAbortError(error)) {
        return;
      }

      if (
        error instanceof ApiClientError &&
        (error.statusCode === 409 || error.code === "EMAIL_ALREADY_EXISTS")
      ) {
        setError("email", {
          type: "server",
          message: "An account with this email already exists.",
        });
      }

      setSubmitError(mapRegisterError(error));
    } finally {
      submitLockRef.current = false;
    }
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (submitLockRef.current || registerMutation.isPending) {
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
          data-testid="register-submit-error"
          className="flex items-start gap-2.5 rounded-lg border border-danger-border bg-danger-soft/50 px-3.5 py-2.5 text-[13px] text-danger focus:outline-none"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 leading-snug">{submitError}</span>
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="register-name" className="block text-[13px] text-foreground">
          Full name
        </Label>
        <Input
          id="register-name"
          type="text"
          autoComplete="name"
          placeholder="Parth Kale"
          disabled={isBusy}
          aria-invalid={errors.name ? "true" : undefined}
          aria-describedby={errors.name ? "register-name-error" : undefined}
          className={cn(
            "h-11 text-[14px]",
            errors.name && "border-danger focus-visible:outline-danger",
          )}
          {...register("name")}
        />
        {errors.name && (
          <p id="register-name-error" className="text-[12px] font-medium text-danger">
            {errors.name.message}
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="register-email" className="block text-[13px] text-foreground">
          Email address
        </Label>
        <Input
          id="register-email"
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          disabled={isBusy}
          aria-invalid={errors.email ? "true" : undefined}
          aria-describedby={errors.email ? "register-email-error" : undefined}
          className={cn(
            "h-11 text-[14px]",
            errors.email && "border-danger focus-visible:outline-danger",
          )}
          {...register("email")}
        />
        {errors.email && (
          <p id="register-email-error" className="text-[12px] font-medium text-danger">
            {errors.email.message}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <PasswordField
          id="register-password"
          label="Password"
          autoComplete="new-password"
          placeholder="At least 12 characters"
          disabled={isBusy}
          hintId="register-password-requirements"
          error={errors.password?.message}
          toggleTestId="register-password-toggle"
          {...register("password")}
        />
        <PasswordRequirements
          id="register-password-requirements"
          password={watchedPassword}
        />
      </div>

      <PasswordField
        id="register-confirm-password"
        label="Confirm password"
        autoComplete="new-password"
        placeholder="Re-enter your password"
        disabled={isBusy}
        error={errors.confirmPassword?.message}
        toggleTestId="register-confirm-password-toggle"
        {...register("confirmPassword")}
      />

      <Button
        type="submit"
        variant="primary"
        size="lg"
        loading={isBusy}
        className="mt-2 h-11 w-full text-[14px] font-semibold"
        data-testid="register-submit-button"
      >
        {isBusy ? "Creating workspace..." : "Create account"}
      </Button>
    </form>
  );
}

import { Link, useLocation } from "react-router-dom";
import { APP_ROUTES } from "@/components/layout/navigation.ts";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import { AuthLayout } from "../components/AuthLayout.tsx";
import { LoginForm } from "../components/LoginForm.tsx";

export function LoginPage() {
  useDocumentTitle("Sign In");
  const location = useLocation();

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to your InfraLens workspace."
      footer={
        <span>
          New to InfraLens?{" "}
          <Link
            to={APP_ROUTES.register}
            state={location.state}
            className="font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring rounded-sm"
          >
            Create an account
          </Link>
        </span>
      }
    >
      <LoginForm />
    </AuthLayout>
  );
}

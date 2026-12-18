import { Link, useLocation } from "react-router-dom";
import { APP_ROUTES } from "@/components/layout/navigation.ts";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import { AuthLayout } from "../components/AuthLayout.tsx";
import { RegisterForm } from "../components/RegisterForm.tsx";

export function RegisterPage() {
  useDocumentTitle("Create Workspace");
  const location = useLocation();

  return (
    <AuthLayout
      title="Create your workspace"
      subtitle="Start managing your infrastructure with InfraLens."
      footer={
        <span>
          Already have a workspace account?{" "}
          <Link
            to={APP_ROUTES.login}
            state={location.state}
            className="font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring rounded-sm"
          >
            Sign in
          </Link>
        </span>
      }
    >
      <RegisterForm />
    </AuthLayout>
  );
}

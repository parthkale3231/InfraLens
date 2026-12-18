import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Server } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { Button } from "./Button.tsx";
import { StatusBadge } from "./StatusBadge.tsx";

describe("Reusable Design System primitives and feedback states", () => {
  it("renders Button variants, disabled state, and loading state cleanly", async () => {
    const onClick = vi.fn();
    const user = userEvent.setup();

    render(
      <div className="space-x-2">
        <Button variant="primary" onClick={onClick}>
          Create Resource
        </Button>
        <Button variant="destructive" loading>
          Deleting
        </Button>
        <Button variant="outline" disabled onClick={onClick}>
          Disabled
        </Button>
      </div>,
    );

    const primary = screen.getByRole("button", { name: "Create Resource" });
    await user.click(primary);
    expect(onClick).toHaveBeenCalledTimes(1);

    const loadingBtn = screen.getByRole("button", { name: /Deleting/i });
    expect(loadingBtn).toBeDisabled();
    expect(loadingBtn).toHaveAttribute("aria-busy", "true");

    const disabledBtn = screen.getByRole("button", { name: "Disabled" });
    expect(disabledBtn).toBeDisabled();
    await user.click(disabledBtn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("renders StatusBadge with semantic icon + readable label across domains", () => {
    render(
      <div>
        <StatusBadge status="HEALTHY" />
        <StatusBadge status="WARNING" />
        <StatusBadge status="CRITICAL" />
        <StatusBadge status="OPEN" />
        <StatusBadge status="INVESTIGATING" />
        <StatusBadge status="RESOLVED" />
        <StatusBadge status="ACTIVE" />
        <StatusBadge status="P1" />
        <StatusBadge status="IMPACTED" />
      </div>,
    );

    expect(screen.getByText("Healthy")).toBeInTheDocument();
    expect(screen.getByText("Warning")).toBeInTheDocument();
    expect(screen.getByText("Critical")).toBeInTheDocument();
    expect(screen.getByText("Open")).toBeInTheDocument();
    expect(screen.getByText("Investigating")).toBeInTheDocument();
    expect(screen.getByText("Resolved")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("P1 Critical")).toBeInTheDocument();
    expect(screen.getByText("Impacted")).toBeInTheDocument();
  });

  it("renders EmptyState, LoadingState, and interactive ErrorState retry", async () => {
    const onRetry = vi.fn();
    const user = userEvent.setup();

    render(
      <div>
        <EmptyState
          icon={Server}
          title="No resources registered"
          description="Register a service to start tracking dependencies."
        />
        <LoadingState label="Loading dependency graph..." rows={2} />
        <ErrorState
          title="Connection failed"
          description="Unable to reach backend endpoint."
          onRetry={onRetry}
        />
      </div>,
    );

    expect(screen.getByText("No resources registered")).toBeInTheDocument();
    expect(
      screen.getByRole("status", { name: "Loading dependency graph..." }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Connection failed");

    await user.click(screen.getByRole("button", { name: /Retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

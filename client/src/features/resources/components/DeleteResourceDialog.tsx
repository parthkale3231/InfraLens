import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/ConfirmDialog.tsx";
import { getErrorCode, getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { useDeleteResourceMutation } from "../hooks/useResources.ts";
import type { ResourceDto } from "../types/resource.ts";

export interface DeleteResourceDialogProps {
  resource: ResourceDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: (resourceId: string) => void;
}

function DeleteResourceDialogContent({
  resource,
  onOpenChange,
  onDeleted,
}: {
  resource: ResourceDto;
  onOpenChange: (open: boolean) => void;
  onDeleted?: (resourceId: string) => void;
}) {
  const deleteMutation = useDeleteResourceMutation();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined);

  const handleConfirm = async () => {
    setErrorMessage(null);
    setErrorCode(undefined);

    try {
      await deleteMutation.mutateAsync(resource.id);
      toast.success(`Deleted resource "${resource.name}".`, { id: "resource-deleted" });
      onOpenChange(false);
      onDeleted?.(resource.id);
    } catch (error) {
      setErrorCode(getErrorCode(error));
      setErrorMessage(getFriendlyErrorMessage(error));
    }
  };

  return (
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      title={`Delete "${resource.name}"?`}
      description={
        resource.source === "CLOUD_IMPORT"
          ? "This removes only the InfraLens inventory record. Your actual AWS resource will NOT be deleted or modified. Any linked dependency edges must be disconnected first."
          : "This permanently removes the infrastructure resource from inventory. Any resources still linked by dependency edges must be disconnected first."
      }
      confirmLabel="Delete Resource"
      loading={deleteMutation.isPending}
      errorMessage={errorMessage}
      onConfirm={handleConfirm}
    >
      {errorCode === "RESOURCE_HAS_DEPENDENCIES" ? (
        <Link
          to={`/topology?resourceId=${resource.id}`}
          onClick={() => onOpenChange(false)}
          className="inline-flex text-[12px] font-medium text-primary underline underline-offset-2"
        >
          Open Topology to disconnect dependency edges
        </Link>
      ) : errorCode === "RESOURCE_IN_ACTIVE_SIMULATION" ? (
        <Link
          to="/simulations"
          onClick={() => onOpenChange(false)}
          className="inline-flex text-[12px] font-medium text-primary underline underline-offset-2"
        >
          Go to Simulations to recover active simulation
        </Link>
      ) : null}
    </ConfirmDialog>
  );
}

export function DeleteResourceDialog({
  resource,
  open,
  onOpenChange,
  onDeleted,
}: DeleteResourceDialogProps) {
  if (!open || !resource) {
    return null;
  }

  return (
    <DeleteResourceDialogContent
      key={resource.id}
      resource={resource}
      onOpenChange={onOpenChange}
      onDeleted={onDeleted}
    />
  );
}

import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/ConfirmDialog.tsx";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { useDisconnectCloudConnectionMutation } from "../hooks/useCloudIntegrations.ts";
import type { CloudConnectionDto } from "../types/cloud.ts";

export interface DisconnectCloudDialogProps {
  connection: CloudConnectionDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDisconnected?: () => void;
}

function DisconnectCloudDialogContent({
  connection,
  onOpenChange,
  onDisconnected,
}: {
  connection: CloudConnectionDto;
  onOpenChange: (open: boolean) => void;
  onDisconnected?: () => void;
}) {
  const disconnectMutation = useDisconnectCloudConnectionMutation();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleConfirm = async () => {
    setErrorMessage(null);
    try {
      const result = await disconnectMutation.mutateAsync(connection.id);
      toast.success(
        `Disconnected "${connection.displayName}". ${result.disconnectedResourceCount} imported resource(s) preserved in inventory.`,
        { id: "cloud-connection-disconnected" },
      );
      onOpenChange(false);
      onDisconnected?.();
    } catch (error) {
      setErrorMessage(getFriendlyErrorMessage(error));
    }
  };

  return (
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      title={`Disconnect "${connection.displayName}"?`}
      description="This clears the configured IAM Role ARN from InfraLens and marks imported resources DISCONNECTED. Existing inventory, dependencies, incidents, and your real AWS resources remain intact."
      confirmLabel="Disconnect AWS"
      loading={disconnectMutation.isPending}
      errorMessage={errorMessage}
      onConfirm={handleConfirm}
    />
  );
}

export function DisconnectCloudDialog({
  connection,
  open,
  onOpenChange,
  onDisconnected,
}: DisconnectCloudDialogProps) {
  if (!open || !connection) {
    return null;
  }

  return (
    <DisconnectCloudDialogContent
      key={connection.id}
      connection={connection}
      onOpenChange={onOpenChange}
      onDisconnected={onDisconnected}
    />
  );
}

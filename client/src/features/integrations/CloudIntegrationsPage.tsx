import {
  CheckCircle2,
  Cloud,
  Info,
  Plus,
  Radar,
  RefreshCw,
  ShieldCheck,
  Unplug,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { RelativeTime } from "@/components/common/RelativeTime.tsx";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card.tsx";
import { StatusBadge } from "@/components/ui/StatusBadge.tsx";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { getCloudConnection } from "./api/cloudApi.ts";
import { AwsSetupWizard } from "./components/AwsSetupWizard.tsx";
import { CloudDiscoveryPreview } from "./components/CloudDiscoveryPreview.tsx";
import { DisconnectCloudDialog } from "./components/DisconnectCloudDialog.tsx";
import {
  useCloudConnectionsQuery,
  useDiscoverCloudResourcesMutation,
  useSyncCloudConnectionMutation,
  useVerifyCloudConnectionMutation,
} from "./hooks/useCloudIntegrations.ts";
import type {
  AwsSetupTemplate,
  CloudConnectionDto,
  CloudDiscoveryResultDto,
} from "./types/cloud.ts";

export function CloudIntegrationsPage() {
  useDocumentTitle("Cloud Integrations");

  const connectionsQuery = useCloudConnectionsQuery();
  const verifyMutation = useVerifyCloudConnectionMutation();
  const discoverMutation = useDiscoverCloudResourcesMutation();
  const syncMutation = useSyncCloudConnectionMutation();

  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardSeed, setWizardSeed] = useState<{
    connection: CloudConnectionDto;
    setupTemplate: AwsSetupTemplate;
  } | null>(null);
  const [activeDiscovery, setActiveDiscovery] = useState<{
    connection: CloudConnectionDto;
    result: CloudDiscoveryResultDto;
  } | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<CloudConnectionDto | null>(
    null,
  );
  const [busyConnectionId, setBusyConnectionId] = useState<string | null>(null);

  const config = connectionsQuery.data?.config;
  const connections = connectionsQuery.data?.connections ?? [];

  const handleResumeSetup = async (connection: CloudConnectionDto) => {
    setBusyConnectionId(connection.id);
    try {
      const detail = await getCloudConnection(connection.id);
      setWizardSeed({
        connection: detail.connection,
        setupTemplate: detail.setupTemplate,
      });
      setWizardOpen(true);
    } catch (error) {
      toast.error(getFriendlyErrorMessage(error));
    } finally {
      setBusyConnectionId(null);
    }
  };

  const handleTestConnection = async (connection: CloudConnectionDto) => {
    setBusyConnectionId(connection.id);
    try {
      const result = await verifyMutation.mutateAsync({
        connectionId: connection.id,
      });
      toast.success(
        `Verified AWS connection for account ${result.connection.maskedAccountId ?? "target"}.`,
        { id: "aws-test-connection" },
      );
    } catch (error) {
      toast.error(getFriendlyErrorMessage(error));
    } finally {
      setBusyConnectionId(null);
    }
  };

  const handleDiscover = async (connection: CloudConnectionDto) => {
    setBusyConnectionId(connection.id);
    try {
      const result = await discoverMutation.mutateAsync({
        connectionId: connection.id,
        payload: { regions: connection.regions },
      });
      setActiveDiscovery({ connection, result });
      toast.success(
        `Discovered ${result.resources.length} AWS resource(s) across ${result.regionsChecked.length} region(s).`,
        { id: "aws-discover-done" },
      );
    } catch (error) {
      toast.error(getFriendlyErrorMessage(error));
    } finally {
      setBusyConnectionId(null);
    }
  };

  const handleSyncNow = async (connection: CloudConnectionDto) => {
    setBusyConnectionId(connection.id);
    try {
      const result = await syncMutation.mutateAsync(connection.id);
      toast.success(
        `Sync finished: ${result.summary.updated} updated, ${result.summary.unchanged} unchanged, ${result.summary.stale} marked stale.`,
        { id: "aws-sync-done" },
      );
    } catch (error) {
      toast.error(getFriendlyErrorMessage(error));
    } finally {
      setBusyConnectionId(null);
    }
  };

  if (connectionsQuery.isLoading) {
    return <LoadingState label="Loading cloud integrations..." rows={4} />;
  }

  if (connectionsQuery.isError) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Cloud Integrations"
          description="Connect optional, read-only cloud provider accounts using delegated role assumption."
        />
        <ErrorState
          description={getFriendlyErrorMessage(connectionsQuery.error)}
          onRetry={() => void connectionsQuery.refetch()}
        />
      </div>
    );
  }

  const integrationEnabled = config?.enabled ?? false;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cloud Integrations"
        description="Optional read-only cloud discovery using STS AssumeRole with per-connection External IDs. No long-lived secrets or mutation permissions are used."
        actions={
          integrationEnabled ? (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setWizardSeed(null);
                setWizardOpen(true);
              }}
            >
              <Plus aria-hidden="true" className="h-4 w-4" />
              Connect AWS
            </Button>
          ) : undefined
        }
      />

      {!integrationEnabled ? (
        <Card className="border-warning-border bg-warning-soft/35">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-[15px]">
              <Info aria-hidden="true" className="h-4 w-4 text-warning" />
              AWS Cloud Integration Is Disabled
            </CardTitle>
            <CardDescription>
              All core InfraLens features (manual inventory, dependency topology,
              incidents, RootLens, and failure simulations) operate normally without cloud
              integration enabled.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-[12px] text-foreground-secondary">
            <p>
              To enable optional read-only AWS discovery, configure{" "}
              <code className="font-mono text-foreground">
                AWS_INTEGRATION_ENABLED=true
              </code>{" "}
              along with{" "}
              <code className="font-mono text-foreground">
                AWS_INTEGRATION_ALLOWED_ROLE_ARNS
              </code>{" "}
              or{" "}
              <code className="font-mono text-foreground">
                AWS_INTEGRATION_ALLOWED_ACCOUNT_IDS
              </code>{" "}
              and{" "}
              <code className="font-mono text-foreground">
                AWS_INTEGRATION_ALLOWED_REGIONS
              </code>{" "}
              in the backend environment, then restart the API server.
            </p>
          </CardContent>
        </Card>
      ) : null}

      <section aria-label="Supported cloud providers">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <Card className="border-primary/35">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-[15px]">
                  <Cloud aria-hidden="true" className="h-4 w-4 text-primary" />
                  Amazon Web Services (AWS)
                </CardTitle>
                <Badge variant={integrationEnabled ? "success" : "neutral"}>
                  {integrationEnabled ? "Available (Read-Only)" : "Disabled"}
                </Badge>
              </div>
              <CardDescription>
                Discovers EC2 instances, RDS DB instances, and S3 buckets via delegated
                STS AssumeRole.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex items-center justify-between gap-2 pt-2 text-[12px]">
              <span className="text-foreground-secondary">
                Allowed regions:{" "}
                <code className="font-mono text-foreground">
                  {config?.allowedRegions.join(", ") || "None"}
                </code>
              </span>
              {integrationEnabled ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setWizardSeed(null);
                    setWizardOpen(true);
                  }}
                >
                  Connect AWS
                </Button>
              ) : null}
            </CardContent>
          </Card>

          <Card className="border-border-subtle opacity-80">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-[15px]">Microsoft Azure</CardTitle>
                <Badge variant="neutral">Future Integration</Badge>
              </div>
              <CardDescription>
                Planned read-only Resource Graph integration using the shared
                CloudProviderAdapter interface.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-2 text-[12px] text-muted">
              Not available in this milestone. Add Azure resources manually in Inventory.
            </CardContent>
          </Card>

          <Card className="border-border-subtle opacity-80">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-[15px]">Google Cloud Platform (GCP)</CardTitle>
                <Badge variant="neutral">Future Integration</Badge>
              </div>
              <CardDescription>
                Planned read-only Cloud Asset Inventory integration via workload identity
                federation.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-2 text-[12px] text-muted">
              Not available in this milestone. Add GCP resources manually in Inventory.
            </CardContent>
          </Card>
        </div>
      </section>

      {activeDiscovery ? (
        <CloudDiscoveryPreview
          connection={activeDiscovery.connection}
          discovery={activeDiscovery.result}
          onDiscoveryRefreshed={(nextResult) =>
            setActiveDiscovery((prev) => (prev ? { ...prev, result: nextResult } : null))
          }
          onImported={() => {
            setActiveDiscovery(null);
          }}
        />
      ) : null}

      <section aria-label="Configured AWS connections" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-foreground">
            Connected Cloud Accounts ({connections.length})
          </h2>
          <Button asChild variant="ghost" size="sm">
            <Link to="/resources?source=CLOUD_IMPORT">View Imported Resources</Link>
          </Button>
        </div>

        {connections.length === 0 ? (
          <EmptyState
            icon={Cloud}
            title="No AWS accounts connected"
            description="Launch the guided AWS setup wizard to generate an External ID and verify delegated read-only IAM role access."
            action={
              integrationEnabled ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setWizardSeed(null);
                    setWizardOpen(true);
                  }}
                >
                  Connect AWS
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-3">
            {connections.map((conn) => {
              const isBusy = busyConnectionId === conn.id;
              const isDisconnected = conn.status === "DISCONNECTED";
              return (
                <Card key={conn.id}>
                  <CardContent className="space-y-4 p-4 sm:p-5">
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-[15px] font-semibold text-foreground">
                            {conn.displayName}
                          </h3>
                          <StatusBadge status={conn.status} />
                          <Badge variant="neutral">{conn.provider}</Badge>
                          {conn.maskedAccountId ? (
                            <Badge variant="neutral" className="font-mono">
                              Account {conn.maskedAccountId}
                            </Badge>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-foreground-secondary">
                          <span>
                            Regions:{" "}
                            <strong className="font-mono text-foreground">
                              {conn.regions.join(", ")}
                            </strong>
                          </span>
                          <span>
                            Imported resources:{" "}
                            <strong className="font-semibold text-foreground tabular-nums">
                              {conn.importedResourceCount ?? 0}
                            </strong>
                          </span>
                          <span>
                            Last successful sync:{" "}
                            {conn.lastSuccessfulSyncAt ? (
                              <RelativeTime
                                value={conn.lastSuccessfulSyncAt}
                                mode="datetime"
                              />
                            ) : (
                              "Never"
                            )}
                          </span>
                        </div>

                        {conn.lastErrorMessage ? (
                          <p className="text-[12px] text-danger">
                            {conn.lastErrorCode ? `[${conn.lastErrorCode}] ` : ""}
                            {conn.lastErrorMessage}
                          </p>
                        ) : null}

                        {conn.lastSyncSummary ? (
                          <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                            <span className="inline-flex items-center gap-1 text-foreground-secondary">
                              <CheckCircle2
                                aria-hidden="true"
                                className="h-3.5 w-3.5 text-success"
                              />
                              Last sync summary:
                            </span>
                            <Badge variant="neutral">
                              Discovered {conn.lastSyncSummary.discovered}
                            </Badge>
                            <Badge variant="neutral">
                              Updated {conn.lastSyncSummary.updated}
                            </Badge>
                            <Badge variant="neutral">
                              Unchanged {conn.lastSyncSummary.unchanged}
                            </Badge>
                            <Badge
                              variant={
                                conn.lastSyncSummary.stale > 0 ? "warning" : "neutral"
                              }
                            >
                              Stale {conn.lastSyncSummary.stale}
                            </Badge>
                            <Badge variant="neutral">
                              Skipped New {conn.lastSyncSummary.skipped}
                            </Badge>
                          </div>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {!conn.roleConfigured || isDisconnected ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={!integrationEnabled || isBusy}
                            onClick={() => void handleResumeSetup(conn)}
                          >
                            Configure Role
                          </Button>
                        ) : (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              loading={isBusy && verifyMutation.isPending}
                              disabled={!integrationEnabled || isBusy}
                              onClick={() => void handleTestConnection(conn)}
                            >
                              <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
                              Test Connection
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              loading={isBusy && discoverMutation.isPending}
                              disabled={!integrationEnabled || isBusy}
                              onClick={() => void handleDiscover(conn)}
                            >
                              <Radar aria-hidden="true" className="h-3.5 w-3.5" />
                              Discover Resources
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              loading={isBusy && syncMutation.isPending}
                              disabled={!integrationEnabled || isBusy}
                              onClick={() => void handleSyncNow(conn)}
                            >
                              <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
                              Sync Now
                            </Button>
                          </>
                        )}
                        {!isDisconnected ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={isBusy}
                            onClick={() => setDisconnectTarget(conn)}
                            className="text-danger hover:bg-danger-soft/40"
                          >
                            <Unplug aria-hidden="true" className="h-3.5 w-3.5" />
                            Disconnect
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {config ? (
        <AwsSetupWizard
          open={wizardOpen}
          onOpenChange={setWizardOpen}
          config={config}
          initialConnection={wizardSeed}
          onDiscovered={(connection, result) =>
            setActiveDiscovery({ connection, result })
          }
        />
      ) : null}

      <DisconnectCloudDialog
        connection={disconnectTarget}
        open={Boolean(disconnectTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setDisconnectTarget(null);
          }
        }}
        onDisconnected={() => {
          if (
            activeDiscovery &&
            disconnectTarget &&
            activeDiscovery.connection.id === disconnectTarget.id
          ) {
            setActiveDiscovery(null);
          }
        }}
      />
    </div>
  );
}

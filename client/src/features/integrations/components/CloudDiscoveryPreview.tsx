import { RESOURCE_ENVIRONMENTS, type ResourceEnvironment } from "@infralens/shared";
import { AlertTriangle, CheckCircle2, CloudDownload, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { EnvironmentBadge } from "@/components/common/EnvironmentBadge.tsx";
import { SearchInput } from "@/components/common/SearchInput.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card.tsx";
import { Label } from "@/components/ui/Label.tsx";
import { Select } from "@/components/ui/Select.tsx";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import { formatEnvironmentLabel } from "@/lib/utils/formatters.ts";
import {
  useDiscoverCloudResourcesMutation,
  useImportCloudResourcesMutation,
} from "../hooks/useCloudIntegrations.ts";
import type { CloudConnectionDto, CloudDiscoveryResultDto } from "../types/cloud.ts";

export interface CloudDiscoveryPreviewProps {
  connection: CloudConnectionDto;
  discovery: CloudDiscoveryResultDto;
  onDiscoveryRefreshed: (result: CloudDiscoveryResultDto) => void;
  onImported: () => void;
}

export function CloudDiscoveryPreview({
  connection,
  discovery,
  onDiscoveryRefreshed,
  onImported,
}: CloudDiscoveryPreviewProps) {
  const discoverMutation = useDiscoverCloudResourcesMutation();
  const importMutation = useImportCloudResourcesMutation();

  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [regionFilter, setRegionFilter] = useState("");
  const [environment, setEnvironment] = useState<ResourceEnvironment>("STAGING");
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(
    () =>
      new Set(
        discovery.resources
          .filter((item) => !item.alreadyImported)
          .map((item) => item.discoveryKey),
      ),
  );
  const [importError, setImportError] = useState<string | null>(null);

  const filteredResources = useMemo(() => {
    const query = search.trim().toLowerCase();
    return discovery.resources.filter((item) => {
      if (typeFilter && item.type !== typeFilter) {
        return false;
      }
      if (regionFilter && item.region !== regionFilter) {
        return false;
      }
      if (query) {
        return (
          item.name.toLowerCase().includes(query) ||
          item.externalResourceId.toLowerCase().includes(query) ||
          item.region.toLowerCase().includes(query)
        );
      }
      return true;
    });
  }, [discovery.resources, regionFilter, search, typeFilter]);

  const selectableFilteredKeys = useMemo(
    () => filteredResources.map((item) => item.discoveryKey),
    [filteredResources],
  );

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handleSelectEligible = () => {
    setSelectedKeys(
      new Set(
        discovery.resources
          .filter((item) => !item.alreadyImported)
          .map((item) => item.discoveryKey),
      ),
    );
  };

  const handleClearSelection = () => {
    setSelectedKeys(new Set());
  };

  const handleRetryDiscovery = async () => {
    setImportError(null);
    try {
      const next = await discoverMutation.mutateAsync({
        connectionId: connection.id,
        payload: { regions: connection.regions },
      });
      onDiscoveryRefreshed(next);
      setSelectedKeys(
        new Set(
          next.resources
            .filter((item) => !item.alreadyImported)
            .map((item) => item.discoveryKey),
        ),
      );
      toast.success("Refreshed AWS discovery preview.", { id: "aws-discovery-retry" });
    } catch (error) {
      setImportError(getFriendlyErrorMessage(error));
    }
  };

  const handleConfirmImport = async () => {
    setImportError(null);
    if (selectedKeys.size === 0) {
      setImportError("Select at least one discovered AWS resource to import.");
      return;
    }

    try {
      const result = await importMutation.mutateAsync({
        connectionId: connection.id,
        payload: {
          previewToken: discovery.previewToken,
          selectedResourceKeys: Array.from(selectedKeys),
          environment,
        },
      });
      toast.success(
        `Imported ${result.importedCount} resource(s) (${result.alreadyImportedCount} already tracked).`,
        { id: "aws-resources-imported" },
      );
      onImported();
    } catch (error) {
      setImportError(getFriendlyErrorMessage(error));
    }
  };

  return (
    <Card className="border-primary/35">
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-[16px]">
              <CloudDownload aria-hidden="true" className="h-4 w-4 text-primary" />
              Discovery Preview — {connection.displayName}
            </CardTitle>
            <p className="mt-1 text-[12px] text-foreground-secondary">
              Found {discovery.resources.length} resource(s) across{" "}
              <span className="font-mono">{discovery.regionsChecked.join(", ")}</span>.
              Recorded InfraLens health initializes to <strong>UNKNOWN</strong> until
              verified.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={discoverMutation.isPending}
            onClick={() => void handleRetryDiscovery()}
          >
            <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
            Refresh Discovery
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {discovery.partialFailure ? (
          <div
            role="status"
            className="flex flex-col gap-2 rounded-lg border border-warning-border bg-warning-soft/45 p-3 text-[12px] sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 h-4 w-4 shrink-0 text-warning"
              />
              <div>
                <p className="font-semibold text-foreground">
                  Partial AWS Discovery Completed
                </p>
                <p className="text-foreground-secondary">
                  One or more services or regions returned partial/denied responses.
                  Permitted resources can still be reviewed and imported safely.
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={discoverMutation.isPending}
              onClick={() => void handleRetryDiscovery()}
            >
              Retry Failed Checks
            </Button>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {discovery.serviceChecks.map((check) => (
            <div
              key={`${check.service}-${check.region}`}
              className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-elevated/45 px-3 py-2 text-[11px]"
            >
              <span className="truncate font-medium text-foreground">
                {check.service} · {check.region}
              </span>
              <Badge
                variant={
                  check.status === "SUCCEEDED"
                    ? "success"
                    : check.status === "ACCESS_DENIED"
                      ? "danger"
                      : "warning"
                }
              >
                {check.status} ({check.discoveredCount})
              </Badge>
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Filter name, ID, or region..."
              label="Search discovered resources"
              className="w-full sm:w-56"
            />
            <Select
              aria-label="Filter discovered resources by type"
              value={typeFilter}
              onChange={(event) => setTypeFilter(event.target.value)}
              className="w-full sm:w-32"
            >
              <option value="">All Types</option>
              <option value="EC2">EC2</option>
              <option value="RDS">RDS</option>
              <option value="S3">S3</option>
            </Select>
            <Select
              aria-label="Filter discovered resources by region"
              value={regionFilter}
              onChange={(event) => setRegionFilter(event.target.value)}
              className="w-full sm:w-36"
            >
              <option value="">All Regions</option>
              {discovery.regionsChecked.map((region) => (
                <option key={region} value={region}>
                  {region}
                </option>
              ))}
            </Select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleSelectEligible}
            >
              Select Eligible
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleClearSelection}
            >
              Clear
            </Button>
            <div className="flex items-center gap-1.5">
              <Label
                htmlFor="import-target-env"
                className="text-[11px] whitespace-nowrap"
              >
                Target Env:
              </Label>
              <Select
                id="import-target-env"
                value={environment}
                onChange={(event) =>
                  setEnvironment(event.target.value as ResourceEnvironment)
                }
                className="w-36"
              >
                {RESOURCE_ENVIRONMENTS.map((envOption) => (
                  <option key={envOption} value={envOption}>
                    {formatEnvironmentLabel(envOption)}
                  </option>
                ))}
              </Select>
            </div>
            <Button
              type="button"
              size="sm"
              loading={importMutation.isPending}
              disabled={selectedKeys.size === 0}
              onClick={() => void handleConfirmImport()}
            >
              Import Selected ({selectedKeys.size})
            </Button>
          </div>
        </div>

        {importError ? (
          <div
            role="alert"
            className="rounded-lg border border-danger-border bg-danger-soft/45 p-3 text-[12px] text-foreground"
          >
            {importError}
          </div>
        ) : null}

        {filteredResources.length === 0 ? (
          <p className="rounded-lg border border-border-subtle bg-elevated/35 p-4 text-center text-[13px] text-foreground-secondary">
            No discovered resources match the current filter criteria.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border-subtle">
            <table className="w-full border-collapse text-left text-[12px]">
              <caption className="sr-only">
                Discovered AWS resources available for import
              </caption>
              <thead className="border-b border-border-subtle bg-elevated/55 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <tr>
                  <th scope="col" className="px-3 py-2.5">
                    Select
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    Resource Name
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    AWS Resource ID
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    Type
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    Region
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    Provider State
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    Import Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {filteredResources.map((item) => {
                  const checked = selectedKeys.has(item.discoveryKey);
                  return (
                    <tr
                      key={item.discoveryKey}
                      className="hover:bg-elevated/35 transition-colors"
                    >
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          aria-label={`Select ${item.name} (${item.externalResourceId})`}
                          checked={checked}
                          onChange={() => toggleKey(item.discoveryKey)}
                          className="h-4 w-4 cursor-pointer accent-primary"
                        />
                      </td>
                      <td className="px-3 py-2.5 font-medium text-foreground">
                        {item.name}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-foreground-secondary">
                        {item.externalResourceId}
                      </td>
                      <td className="px-3 py-2.5">
                        <Badge variant="neutral">{item.type}</Badge>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px]">{item.region}</td>
                      <td className="px-3 py-2.5">
                        <Badge variant="neutral" className="font-mono">
                          {item.providerState}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5">
                        {item.alreadyImported ? (
                          <Badge variant="success">
                            <CheckCircle2 aria-hidden="true" className="h-3 w-3" />
                            Already Imported
                          </Badge>
                        ) : (
                          <Badge variant="primary">Ready</Badge>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-foreground-secondary">
          <span>
            Showing {selectableFilteredKeys.length} of {discovery.resources.length}{" "}
            discovered asset(s).
          </span>
          <span className="inline-flex items-center gap-1.5">
            Target import environment: <EnvironmentBadge environment={environment} />
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

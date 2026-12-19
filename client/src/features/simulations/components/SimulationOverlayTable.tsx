import type { SimulationOverlayState } from "@infralens/shared";
import { Radar } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { EnvironmentBadge } from "@/components/common/EnvironmentBadge.tsx";
import { ResourceTypeIcon } from "@/components/common/ResourceTypeIcon.tsx";
import { SearchInput } from "@/components/common/SearchInput.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card.tsx";
import { Select } from "@/components/ui/Select.tsx";
import { StatusBadge } from "@/components/ui/StatusBadge.tsx";
import type { SimulationOverlayResult } from "../types/simulation.ts";

export interface SimulationOverlayTableProps {
  simulationId: string;
  overlay: SimulationOverlayResult;
}

export function SimulationOverlayTable({
  simulationId,
  overlay,
}: SimulationOverlayTableProps) {
  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState<SimulationOverlayState | "">("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return overlay.resources.filter((item) => {
      if (stateFilter && item.simulationState !== stateFilter) {
        return false;
      }
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !item.region.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [overlay.resources, search, stateFilter]);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Live Simulation Overlay</CardTitle>
            <CardDescription className="mt-1">
              Computed non-destructively from the active simulation and live topology.
              Recorded health remains authoritative.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
            <Badge variant="danger">Failed: {overlay.summary.failedCount}</Badge>
            <Badge variant="warning">Impacted: {overlay.summary.impactedCount}</Badge>
            <Badge variant="neutral">Unaffected: {overlay.summary.unaffectedCount}</Badge>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Filter overlay resources..."
            label="Filter simulation overlay"
            className="w-full sm:w-64"
          />
          <Select
            aria-label="Filter by simulation state"
            value={stateFilter}
            onChange={(event) =>
              setStateFilter((event.target.value as SimulationOverlayState) || "")
            }
            className="w-full sm:w-44"
          >
            <option value="">All Overlay States</option>
            <option value="FAILED">Failed</option>
            <option value="IMPACTED">Impacted</option>
            <option value="UNAFFECTED">Unaffected</option>
          </Select>
        </div>

        <div className="overflow-x-auto rounded-lg border border-border-subtle">
          <table className="w-full border-collapse text-left text-[13px]">
            <caption className="sr-only">
              Active simulation overlay status by resource
            </caption>
            <thead>
              <tr className="border-b border-border-subtle bg-elevated/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th scope="col" className="px-3.5 py-2.5">
                  Resource
                </th>
                <th scope="col" className="px-3.5 py-2.5">
                  Recorded Health
                </th>
                <th scope="col" className="px-3.5 py-2.5">
                  Overlay State
                </th>
                <th scope="col" className="px-3.5 py-2.5">
                  Effective Status
                </th>
                <th scope="col" className="px-3.5 py-2.5">
                  Distance
                </th>
                <th scope="col" className="px-3.5 py-2.5 text-right">
                  Simulated RCA
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {filtered.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-6 text-center text-[12px] text-foreground-secondary"
                  >
                    No overlay resources match your filters.
                  </td>
                </tr>
              ) : (
                filtered.map((item) => (
                  <tr key={item.resourceId} className="hover:bg-elevated/35">
                    <td className="px-3.5 py-2.5">
                      <div className="flex items-center gap-1.5 font-medium text-foreground">
                        <ResourceTypeIcon type={item.type} />
                        <Link
                          to={`/resources/${item.resourceId}`}
                          className="hover:text-primary"
                        >
                          {item.name}
                        </Link>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5">
                        <EnvironmentBadge environment={item.environment} />
                        <span className="text-[11px] text-foreground-secondary">
                          {item.region}
                        </span>
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <StatusBadge status={item.recordedStatus} />
                    </td>
                    <td className="px-3.5 py-2.5">
                      <StatusBadge status={item.simulationState} />
                    </td>
                    <td className="px-3.5 py-2.5">
                      <StatusBadge status={item.effectiveStatus} />
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-[12px] text-foreground-secondary">
                      {item.simulationState === "FAILED"
                        ? "Origin (0)"
                        : item.dependencyDistance !== null
                          ? `${item.dependencyDistance} hop(s)${item.impactType ? ` (${item.impactType})` : ""}`
                          : "—"}
                    </td>
                    <td className="px-3.5 py-2.5 text-right">
                      <Button asChild variant="ghost" size="sm" className="h-7 text-xs">
                        <Link
                          to={`/root-cause?mode=simulation&simulationId=${simulationId}&resourceId=${item.resourceId}`}
                        >
                          <Radar aria-hidden="true" className="h-3 w-3" />
                          Analyze
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

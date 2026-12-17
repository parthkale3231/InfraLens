import type { ResourceType } from "@infralens/shared";

/**
 * Non-destructive, diagnostic investigation checklist organized by infrastructure
 * resource type. Recommendations guide operator triage without claiming confirmed faults.
 */
export const INVESTIGATION_RECOMMENDATIONS_CATALOG: Readonly<
  Record<ResourceType, readonly string[]>
> = {
  EC2: [
    "Inspect instance system status checks and host reachability metrics.",
    "Review operating system resource utilization and recent service logs.",
    "Verify security group rules and recent instance configuration changes.",
  ],
  RDS: [
    "Verify database connectivity.",
    "Inspect active connections and connection pools.",
    "Review database availability and recent changes.",
  ],
  S3: [
    "Verify bucket availability and object access permissions.",
    "Review recent bucket policy or lifecycle rule changes.",
    "Check request error rates and throttling indicators.",
  ],
  LAMBDA: [
    "Review recent invocation error logs and timeout counts.",
    "Inspect concurrency limits and downstream throttling behavior.",
    "Check recent function deployment packages and environment configurations.",
  ],
  EKS: [
    "Inspect workload readiness.",
    "Review recent pod events.",
    "Check resource requests and limits.",
  ],
  LOAD_BALANCER: [
    "Inspect target group health check results and registered backends.",
    "Review listener routing rules and TLS certificate validity.",
    "Check HTTP 5xx error spikes and connection timeout telemetry.",
  ],
  VIRTUAL_MACHINE: [
    "Check VM guest OS responsiveness and hypervisor status.",
    "Inspect CPU, memory, and disk capacity utilization.",
    "Review recent system updates or local firewall modifications.",
  ],
  DATABASE: [
    "Verify database connectivity.",
    "Inspect active connections and connection pools.",
    "Review database availability and recent changes.",
  ],
  REDIS: [
    "Review cache availability.",
    "Inspect memory utilization.",
    "Check connection capacity.",
  ],
  KUBERNETES: [
    "Inspect workload readiness.",
    "Review recent pod events.",
    "Check resource requests and limits.",
  ],
  DOCKER_CONTAINER: [
    "Inspect container runtime health status and restart history.",
    "Review standard output logs for exit codes or startup failures.",
    "Verify container resource limits and host volume mounts.",
  ],
  API_SERVICE: [
    "Review recent application errors.",
    "Check dependency connectivity.",
    "Inspect recent deployments.",
  ],
  STORAGE: [
    "Verify storage volume mount status and read/write availability.",
    "Inspect available disk capacity and IOPS saturation.",
    "Review recent snapshot, replication, or permission changes.",
  ],
  NETWORK: [
    "Review routing configuration.",
    "Check connectivity between affected services.",
    "Review relevant network policy changes.",
  ],
  OTHER: [
    "Review recorded service health checks and recent operational events.",
    "Verify network connectivity to adjacent dependencies and consumers.",
    "Inspect recent configuration changes or deployments affecting this resource.",
  ],
};

export function getInvestigationRecommendations(resourceType: ResourceType): string[] {
  return [...INVESTIGATION_RECOMMENDATIONS_CATALOG[resourceType]];
}

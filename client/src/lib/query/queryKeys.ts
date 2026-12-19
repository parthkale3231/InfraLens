export type QueryUserScope = string | null | undefined;

function normalizeScope(userId: QueryUserScope): string {
  return userId ?? "anonymous";
}

export const queryKeys = {
  system: {
    all: ["system"] as const,
    apiHealth: () => [...queryKeys.system.all, "api-health"] as const,
  },
  auth: {
    all: ["auth"] as const,
    me: () => [...queryKeys.auth.all, "me"] as const,
  },
  resources: {
    all: ["resources"] as const,
    scoped: (userId: QueryUserScope) =>
      [...queryKeys.resources.all, normalizeScope(userId)] as const,
    stats: (userId: QueryUserScope) =>
      [...queryKeys.resources.scoped(userId), "stats"] as const,
    list: (userId: QueryUserScope, params: Record<string, unknown> = {}) =>
      [...queryKeys.resources.scoped(userId), "list", params] as const,
    detail: (userId: QueryUserScope, resourceId: string) =>
      [...queryKeys.resources.scoped(userId), "detail", resourceId] as const,
    metrics: (userId: QueryUserScope, resourceId: string) =>
      [...queryKeys.resources.scoped(userId), "metrics", resourceId] as const,
  },
  dependencies: {
    all: ["dependencies"] as const,
    scoped: (userId: QueryUserScope) =>
      [...queryKeys.dependencies.all, normalizeScope(userId)] as const,
    topology: (userId: QueryUserScope) =>
      [...queryKeys.dependencies.scoped(userId), "topology"] as const,
    resource: (userId: QueryUserScope, resourceId: string) =>
      [...queryKeys.dependencies.scoped(userId), "resource", resourceId] as const,
    impact: (userId: QueryUserScope, resourceId: string) =>
      [...queryKeys.dependencies.scoped(userId), "impact", resourceId] as const,
  },
  incidents: {
    all: ["incidents"] as const,
    scoped: (userId: QueryUserScope) =>
      [...queryKeys.incidents.all, normalizeScope(userId)] as const,
    stats: (userId: QueryUserScope, source?: string) =>
      [...queryKeys.incidents.scoped(userId), "stats", source ?? "ALL"] as const,
    list: (userId: QueryUserScope, params: Record<string, unknown> = {}) =>
      [...queryKeys.incidents.scoped(userId), "list", params] as const,
    detail: (userId: QueryUserScope, incidentId: string) =>
      [...queryKeys.incidents.scoped(userId), "detail", incidentId] as const,
    timeline: (userId: QueryUserScope, incidentId: string) =>
      [...queryKeys.incidents.scoped(userId), "timeline", incidentId] as const,
  },
  rootCause: {
    all: ["root-cause"] as const,
    scoped: (userId: QueryUserScope) =>
      [...queryKeys.rootCause.all, normalizeScope(userId)] as const,
    resource: (userId: QueryUserScope, resourceId: string) =>
      [...queryKeys.rootCause.scoped(userId), "resource", resourceId] as const,
    incident: (userId: QueryUserScope, incidentId: string) =>
      [...queryKeys.rootCause.scoped(userId), "incident", incidentId] as const,
    simulation: (userId: QueryUserScope, simulationId: string, resourceId: string) =>
      [
        ...queryKeys.rootCause.scoped(userId),
        "simulation",
        simulationId,
        resourceId,
      ] as const,
  },
  simulations: {
    all: ["simulations"] as const,
    scoped: (userId: QueryUserScope) =>
      [...queryKeys.simulations.all, normalizeScope(userId)] as const,
    active: (userId: QueryUserScope) =>
      [...queryKeys.simulations.scoped(userId), "active"] as const,
    list: (userId: QueryUserScope, params: Record<string, unknown> = {}) =>
      [...queryKeys.simulations.scoped(userId), "list", params] as const,
    detail: (userId: QueryUserScope, simulationId: string) =>
      [...queryKeys.simulations.scoped(userId), "detail", simulationId] as const,
  },
  cloud: {
    all: ["cloud"] as const,
    scoped: (userId: QueryUserScope) =>
      [...queryKeys.cloud.all, normalizeScope(userId)] as const,
    connections: (userId: QueryUserScope) =>
      [...queryKeys.cloud.scoped(userId), "connections"] as const,
    connectionDetail: (userId: QueryUserScope, connectionId: string) =>
      [...queryKeys.cloud.scoped(userId), "connection", connectionId] as const,
    costs: (userId: QueryUserScope, connectionId: string) =>
      [...queryKeys.cloud.scoped(userId), "costs", connectionId] as const,
    monitoring: (
      userId: QueryUserScope,
      connectionId: string,
      params: Record<string, unknown> = {},
    ) => [...queryKeys.cloud.scoped(userId), "monitoring", connectionId, params] as const,
  },
} as const;

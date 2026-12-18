export const queryKeys = {
  system: {
    all: ["system"] as const,
    apiHealth: () => [...queryKeys.system.all, "api-health"] as const,
  },
  // Reserved ownership-scoped namespaces for Prompt 12+ cache invalidation.
  auth: {
    all: ["auth"] as const,
    session: () => [...queryKeys.auth.all, "session"] as const,
  },
  resources: {
    all: ["resources"] as const,
  },
  incidents: {
    all: ["incidents"] as const,
  },
  simulations: {
    all: ["simulations"] as const,
  },
} as const;

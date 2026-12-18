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
  },
  dependencies: {
    all: ["dependencies"] as const,
  },
  incidents: {
    all: ["incidents"] as const,
  },
  rootCause: {
    all: ["root-cause"] as const,
  },
  simulations: {
    all: ["simulations"] as const,
  },
} as const;

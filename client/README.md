# InfraLens Frontend (`@infralens/client`)

The web console for InfraLens, built with React 19, TypeScript 6, Vite 8, Tailwind CSS v4, React Router, TanStack Query, React Flow, Dagre, and Recharts.

## Overview

`client/` implements the authenticated single-page application consuming `@infralens/shared` schemas and the Express REST API under `/api/v1`:

- **Authentication & Session Protection:** Cookie-based session restoration (`/auth/me`), login/registration forms (`react-hook-form` + Zod), CSRF `X-Requested-With` header injection, session-epoch stale-`401` defense, and per-user query cache isolation.
- **Operational Workspaces:** Operations Overview (`/overview`), Resource Inventory & Detail (`/resources`, `/resources/:id`), Interactive Dependency Topology (`/topology`), Incident Management & Investigation (`/incidents`, `/incidents/:id`), RootLens RCA (`/root-cause`), Failure Simulations (`/simulations`, `/simulations/:id`), AWS Cloud Integrations (`/integrations`), Cost Analytics (`/costs`), CloudWatch Monitoring (`/monitoring`), and Console Settings (`/settings`).
- **Theming & Responsive UI:** Semantic dark-default / light-mode CSS tokens, self-hosted `@fontsource/inter` and `@fontsource/jetbrains-mono` typography, and responsive desktop/mobile navigation drawers.

## Development & Build Commands

Run commands from the repository root so `@infralens/shared` builds cleanly before frontend checks:

```bash
# Start Vite dev server (http://localhost:5173, proxies /api -> http://localhost:5000)
npm run dev -w client

# TypeScript checks (production app, Vite config, and Vitest test configs)
npm run typecheck -w client

# ESLint validation
npm run lint -w client

# Frontend Vitest + React Testing Library suite (mocked fetch, jsdom)
npm run test -w client

# Production Vite bundle output -> client/dist/
npm run build -w client
```

> **Note:** Configure optional `VITE_API_BASE_URL` only if serving the frontend against a non-proxied API origin; by default the client resolves `/api/v1`.

## Architecture & Testing Docs

- [Frontend Architecture](../docs/FRONTEND_ARCHITECTURE.md)
- [Frontend Authentication & Sessions](../docs/FRONTEND_AUTHENTICATION.md)
- [Frontend Operations Dashboard & Resources](../docs/FRONTEND_DASHBOARD.md)
- [Frontend Interactive Service Topology](../docs/FRONTEND_TOPOLOGY.md)
- [Frontend Incident Management & Investigation](../docs/FRONTEND_INCIDENTS.md)
- [Frontend RootLens Analysis](../docs/FRONTEND_ROOTLENS.md)
- [Frontend Failure Simulation & Recovery](../docs/FRONTEND_SIMULATIONS.md)
- [Testing & Quality Verification](../docs/TESTING.md)

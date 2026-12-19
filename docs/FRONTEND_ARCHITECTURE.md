# InfraLens Frontend Architecture

This guide documents the React frontend foundation inside `client/`, covering application structure, styling tokens, theming, state boundaries, API integration, and test isolation.

---

## 1. Folder Structure

```text
client/
├── index.html                  # Document shell + anti-flash theme bootstrap script
├── public/
│   └── favicon.svg             # Crisp inline SVG favicon
├── vite.config.ts              # React, Tailwind v4 plugin, Rolldown vendor chunking, @/ alias, /api proxy
├── vitest.config.ts            # jsdom test environment and setupFiles
├── tsconfig.app.json           # Production app TypeScript config (excludes tests)
├── tsconfig.test.json          # Test TypeScript config
└── src/
    ├── main.tsx                # Bundled Inter & JetBrains Mono fonts + React entry
    ├── App.tsx                 # Root composition of AppProviders + AppRouter
    ├── styles/
    │   ├── tokens.css          # Dark/light semantic CSS variables
    │   └── globals.css         # Tailwind v4 @theme bindings & base accessibility rules
    ├── app/
    │   ├── providers/          # AppProviders, ThemeProvider, LayoutPreferencesProvider, AuthSessionProvider
    │   └── router/             # Guest/Protected/Root routes (routes.tsx) + BrowserRouter wrapper
    ├── components/
    │   ├── common/             # PageHeader, MetricCard, ChartCard, DataTable, ConfirmDialog, ResponsiveDrawer, ResourceSelector, IncidentSelector
    │   ├── feedback/           # EmptyState, ErrorState, LoadingState
    │   ├── layout/             # AppShell (+ ActiveSimulationBanner), AppHeader (+ AccountMenu), Sidebar, MobileNavDrawer, navigation
    │   └── ui/                 # Button, IconButton, Card, Badge, StatusBadge, inputs, Tooltip
    ├── features/               # Route modules (auth, overview, resources, topology, incidents, root-cause, simulations, integrations, costs, monitoring, settings, errors)
    ├── hooks/                  # useTheme, useLayoutPreferences, useApiHealthQuery, useOwnerQueryKeyScope, useDocumentTitle
    ├── lib/
    │   ├── api/                # Fetch wrapper (client.ts), friendly error translation (errorMessages.ts), system health (health.ts)
    │   ├── query/              # TanStack Query client defaults & user-scoped queryKeys
    │   └── utils/              # cn(), safe localStorage wrapper, dateTime formatting, formatters (USD/duration/labels)
    └── test/                   # Vitest setup (setup.ts) & renderApp() helper (excluded from prod build)
```

---

## 2. Design Token and Theme Architecture

- **Semantic CSS variables (`client/src/styles/tokens.css`):** Theme colors live on `:root` / `html.dark` (dark default) and `html.light`. Components consume Tailwind semantic classes mapped via `@theme inline` (`bg-canvas`, `bg-sidebar`, `bg-surface`, `bg-elevated`, `border-border`, `text-foreground`, `text-primary`, status colors) rather than hardcoding hex values.
- **Zero-flash initialization (`client/index.html`):** A small synchronous inline script reads `localStorage.getItem("infralens.theme")` before first paint and sets `dark` or `light` on `document.documentElement`, defaulting to `dark`.
- **Self-hosted typography:** `@fontsource/inter` and `@fontsource/jetbrains-mono` weights (400-700) are imported directly in `client/src/main.tsx` so typography renders reliably offline and in CI without third-party CDN requests.
- **Accessibility & motion hygiene:** `globals.css` honors `prefers-reduced-motion: reduce`, interactive controls expose visible focus rings, and `StatusBadge` always pairs a crisp `lucide-react` icon with a human-readable label.

---

## 3. State Management Boundaries

InfraLens keeps server state cleanly separated from local UI preferences:

1. **Server state (`@tanstack/react-query`):** Configured in `client/src/lib/query/queryClient.ts` (`staleTime: 60s`, `gcTime: 5m`, `refetchOnWindowFocus: false`, selective retries excluding 4xx and aborted requests). Private workspace cache keys in `client/src/lib/query/queryKeys.ts` are explicitly scoped by authenticated `userId` (`useOwnerQueryKeyScope()`) and wiped on logout via `clearPrivateQueryCache()`.
2. **Local UI preferences (`React Context` + `localStorage`):**
   - `ThemeProvider`: persists only `infralens.theme` (`"dark"` | `"light"`).
   - `LayoutPreferencesProvider`: persists only `infralens.sidebar.collapsed` (`"true"` | `"false"`).
   - Never persists secrets, tokens, cookies, or operational infrastructure records in `localStorage`.

---

## 4. API Client & Security Conventions

- **Base URL resolution:** Reads optional `VITE_API_BASE_URL` cleanly and defaults to `/api/v1`, which Vite proxies to `http://localhost:5000` during local development (`client/vite.config.ts`).
- **Cookie-based authentication readiness:** Every request sets `credentials: "include"` so HTTP-only session cookies attach automatically.
- **CSRF alignment:** State-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) automatically include `X-Requested-With: XMLHttpRequest` to satisfy backend CSRF protection middleware without custom per-call boilerplate.
- **Standard envelopes & errors:**
  - `apiRequest<T>()` unwraps the standard `{ success: true, message, data, timestamp }` envelope.
  - `apiRequestRaw<T>()` supports top-level JSON payloads such as `GET /api/v1/health`.
  - Failures normalize into `ApiClientError` (`statusCode`, `code`, `isNetworkError`, `isAborted`), and HTTP `401` invokes an optional caller handler cleanly without hardcoded redirect loops.

---

## 5. Responsive Layout & Navigation

- **Desktop (`md` and above):** Sticky left sidebar (`252px` expanded / `72px` compact icon rail with tooltips) + sticky header bar showing route breadcrumbs, backend API availability badge, and theme switcher.
- **Mobile (`< md`):** Radix Dialog slide-over `MobileNavDrawer` triggered from the header hamburger button; supports Escape dismissal, focus management, explicit close controls, and automatic close after navigation.
- **Lazy routes:** All feature and detail views (`/login`, `/register`, `/overview`, `/resources`, `/resources/:id`, `/topology`, `/incidents`, `/incidents/:id`, `/root-cause`, `/simulations`, `/simulations/:id`, `/integrations`, `/costs`, `/monitoring`, `/settings`) are lazily loaded with route-level `Suspense` (`LoadingState`), code-split via Rolldown vendor chunks, and guarded by `RouteErrorBoundary` plus `NotFoundPage`.

---

## 6. Frontend Build & Test Isolation

- `client/tsconfig.app.json` excludes `src/**/*.test.ts`, `src/**/*.test.tsx`, and `src/test/**` so typechecking production code strictly validates only shipping code, and Vite bundles starting from `src/main.tsx` never emit test files into `client/dist/`.
- Vitest runs against `jsdom` with `@testing-library/react` and `@testing-library/user-event`, mocking `fetch` cleanly so automated tests never require a running backend server or MongoDB instance.

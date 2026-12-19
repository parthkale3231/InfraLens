# InfraLens Frontend Authentication Architecture

This guide documents client-side authentication, HTTP-only cookie session restoration, protected routing, query cache isolation, and verification for `client/`.

---

## 1. Authentication & Session Flow

```mermaid
sequenceDiagram
    autonumber
    participant User as Browser User
    participant Guard as ProtectedRoute / GuestRoute
    participant RQ as TanStack Query (["auth", "me"])
    participant API as Express /api/v1/auth/*

    User->>Guard: Open /overview (or /topology)
    Guard->>RQ: useCurrentUser() -> GET /api/v1/auth/me (credentials: include)
    alt Valid HTTP-only Session Cookie
        API-->>RQ: 200 OK { user: AuthenticatedUser }
        Guard-->>User: Render AppShell + Overview / Topology
    else Missing / Expired Session Cookie (401)
        API-->>RQ: 401 UNAUTHORIZED (mapped cleanly to null)
        Guard-->>User: Navigate to /login (preserving safe return path)
        User->>API: POST /api/v1/auth/login (Origin + X-Requested-With + JSON)
        API-->>User: 200 OK + Set-Cookie (HttpOnly, SameSite=Lax) + { user }
        User->>RQ: Bump session epoch, clear private cache, set ["auth", "me"] = user
        User-->>Guard: Navigate back to intended workspace destination
    else Network / 5xx Failure
        API-->>RQ: Transport / Server Error
        Guard-->>User: Render retryable connection ErrorState (no false guest redirect)
    end
```

---

## 2. Architecture & Design Boundaries

- **Single identity source of truth:** `useCurrentUser()` queries `["auth", "me"]` via `GET /api/v1/auth/me`. Authenticated identity lives exclusively in TanStack Query cache; `localStorage` and `sessionStorage` store zero tokens, passwords, or user objects (only non-sensitive theme and sidebar width preferences).
- **Cookie-based sessions & CSRF alignment:** Every call through `apiRequest()` uses `credentials: "include"` so Express HTTP-only cookies attach automatically, while mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`) include `X-Requested-With: XMLHttpRequest` to satisfy backend CSRF middleware alongside browser `Origin` headers.
- **Session state distinction:**
  - `isPending`: Renders a calm loading screen without flashing protected views or the login page.
  - `data === null` (HTTP `401` on `/auth/me`): Treated cleanly as a guest state rather than an error alert.
  - `isError` (network or `5xx` on `/auth/me`): Displays an accessible connection failure view with a retry trigger instead of falsely classifying the user as signed out.
- **Session epoch protection against stale 401s:** `client/src/lib/api/client.ts` captures the current monotonic session epoch when starting each request and calls `advanceSessionEpoch()` on login, registration, logout, or confirmed session expiry. Stale `401` errors arriving after a new session begins cannot clear the newer session.

---

## 3. Login & Registration Workflows

### 3.1 Login (`POST /api/v1/auth/login`)

- Implemented with `react-hook-form` (`zodResolver(loginSchema)` from `@infralens/shared`).
- Validates normalized email addresses and non-empty passwords (`1–128` chars) without applying registration minimum length rules to existing passwords.
- Maps backend responses (`401 INVALID_CREDENTIALS`, `429 RATE_LIMIT_EXCEEDED`, `NETWORK_ERROR`, `5xx`) into user-safe alerts while preserving typed email inputs and moving focus to the alert for screen readers.
- Sets `suppressUnauthorizedHandler: true` so wrong passwords never trigger global session-expired handling.

### 3.2 Registration (`POST /api/v1/auth/register`)

- Composes `registerSchema` (`@infralens/shared`) on the client with `confirmPassword` matching in `registerFormSchema` (`client/src/features/auth/types/auth.ts`).
- Displays the real backend rule (`12–128 characters required`) via `PasswordRequirements` without inventing arbitrary character class rules or trimming passwords.
- Strips `confirmPassword` before sending `{ name, email, password }` to `POST /api/v1/auth/register`.
- Because registration immediately sets the HTTP-only session cookie, `useRegister()` populates `["auth", "me"]` and enters the workspace directly without a second sign-in.

---

## 4. Protected Routes, Guest Routes, and Safe Redirects

- **Public guest-only routes (`/login`, `/register`):** Wrapped in `GuestRoute`; signed-in users are redirected into the workspace automatically.
- **Protected workspace routes (`/overview`, `/resources`, `/resources/:id`, `/topology`, `/incidents`, `/incidents/:id`, `/root-cause`, `/simulations`, `/simulations/:id`, `/integrations`, `/costs`, `/monitoring`, `/settings`):** Wrapped in `ProtectedRoute` + `AppShell`. Unauthenticated visitors are redirected to `/login` with `state.from` saved.
- **Root route (`/`):** `RootRedirect` checks `/auth/me` and navigates authenticated users to `/overview` and guests to `/login`.
- **Open-redirect & logout return-path defense:** `resolveSafeAuthRedirect()` accepts only validated internal paths starting with a single `/` (rejecting external URLs, `//protocol-relative` paths, backslashes, `/login`, and `/register`). During an explicit Sign Out, `AuthSessionProvider` sets a StrictMode-safe explicit-logout flag (`isExplicitLogout`) so `ProtectedRoute` omits `state.from` on redirect to `/login` (preventing User A's last visited route from carrying over to a subsequent sign-in or registration by User B); `GuestRoute` clears the flag once the login/register screen settles.
- **Synchronous double-submit mutex:** Both `LoginForm` and `RegisterForm` pair React state disabling with a synchronous `submitLockRef` guard across async Zod schema validation so rapid sub-frame clicks cannot dispatch duplicate `POST /auth/login` or `POST /auth/register` requests.

---

## 5. Cache Isolation & Logout Behavior

- **Account switches (`useLogin`, `useRegister`):** Advances session epoch, cancels pending queries, removes all non-`system`/non-`auth` private cached queries via `clearPrivateQueryCache(queryClient)`, and populates `["auth", "me"]` with the newly signed-in user.
- **Logout (`useLogout` -> `POST /auth/logout`):**
  1. Immediately advances the session epoch and wipes private domain caches so cached tenant records cannot remain visible.
  2. When `POST /auth/logout` succeeds (including idempotent server behavior for already-expired sessions), sets `["auth", "me"]` to `null` and navigates cleanly to `/login`.
  3. When `POST /auth/logout` fails due to a network or server error, `AuthSessionProvider` sets `logoutBlockedError` so `ProtectedRoute` hides private workspace content and displays a `Retry sign out` screen rather than falsely claiming the server cookie was revoked. Note that if the user manually refreshes the browser before retrying logout, the server still holds the unrevoked HTTP-only cookie and `GET /api/v1/auth/me` will honestly restore that active session until `POST /auth/logout` succeeds or the session expires.

---

## 6. Testing & Verification

Frontend Vitest suites under `client/src/features/auth/` verify form validation, password visibility toggles, CSRF header and cookie configuration, client hardening (`429` no-retry, `response.text()` transport errors, non-JSON `401`, session epoch isolation), protected/guest route guards, redirect sanitization, cache wiping on login/logout, and logout-failure isolation using mocked `fetch` without connecting to MongoDB Atlas.

---

## 7. Known Scope Boundaries

- InfraLens currently supports email/password authentication via HTTP-only cookies; password reset flows, email verification, "Remember me" persistent toggles, and OAuth/social providers are outside the current scope.
- All protected domain workspace routes (`/overview`, `/resources`, `/topology`, `/incidents`, `/root-cause`, `/simulations`, `/integrations`, `/costs`, `/monitoring`, `/settings`) are implemented and consume live authenticated backend APIs.

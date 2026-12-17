# InfraLens Authorization & Ownership Architecture

> **Scope Distinction:** The authentication middleware (`requireAuth`) and ownership utilities (`server/src/utils/authorization.ts`) are **implemented and verified**. Domain models for infrastructure resources, resource dependencies, incidents, infrastructure events, and RCA reports are **planned for upcoming milestones** and do not exist in the codebase yet.

---

## 1. Authentication vs. Authorization

| Concern            | Question Answered                                         | Implemented Mechanism                                                                                                                                             |
| ------------------ | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Authentication** | Who is making this request?                               | `requireAuth` (`server/src/middlewares/auth.middleware.ts`) validates the HTTP-only JWT cookie, `tokenVersion`, and active status in MongoDB, setting `req.user`. |
| **Authorization**  | Can this authenticated user access or mutate this record? | `server/src/utils/authorization.ts` extracts the trusted `ownerId` from `req.user` and scopes every query to `{ ownerId }`.                                       |

InfraLens uses **private, user-owned workspaces** rather than multi-tenant organizations or complex RBAC hierarchies. Every domain record belongs to a single `ownerId` (`ObjectId` referencing `User`).

---

## 2. Authorization Flow

```mermaid
sequenceDiagram
    autonumber
    participant Client as Authenticated Client
    participant Auth as requireAuth Middleware
    participant Authz as authorization.ts Utilities
    participant Service as Domain Service (Planned)
    participant DB as MongoDB

    Client->>Auth: Request with HTTP-only session cookie
    Auth->>DB: Verify user exists, isActive, and tokenVersion matches
    DB-->>Auth: Verified user -> req.user set
    Auth->>Service: Forward to route handler
    Service->>Authz: getAuthenticatedUserId(req)
    Authz-->>Service: Trusted server-derived ownerId
    Service->>Authz: buildOwnedResourceFilter(resourceId, ownerId)
    Authz-->>Service: { _id: resourceId, ownerId }
    Service->>DB: ResourceModel.findOne({ _id, ownerId })
    alt Record found for ownerId
        DB-->>Client: 200 OK (sanitized resource DTO)
    else Missing or owned by another user
        DB-->>Client: 404 RESOURCE_NOT_FOUND (no existence leak)
    end
```

---

## 3. Current Identity Resolution (`server/src/utils/authorization.ts`)

- `getAuthenticatedUser(req)` returns `req.user` only after verifying `req.user` exists and `req.user.id` is a valid MongoDB `ObjectId`; otherwise it throws `AppError("Authentication required", 401, "UNAUTHORIZED")`.
- `getAuthenticatedUserId(req)` returns `getAuthenticatedUser(req).id`.
- **Untrusted inputs ignored:** Ownership identity is **never** read from `req.body.ownerId`, `req.query.ownerId`, `req.params`, or custom headers such as `X-User-Id`.

---

## 4. Ownership-Scoped MongoDB Queries

Two query-scoping helpers are provided:

1. **`buildOwnedResourceFilter(resourceId, ownerId)`**
   - Validates `resourceId` (`400 INVALID_ID` if malformed) and `ownerId` (`401 UNAUTHORIZED` if malformed).
   - Returns `{ _id: resourceId, ownerId }`.
2. **`buildOwnedScopeFilter(ownerId, extraFilter)`**
   - Validates `ownerId` (`401 UNAUTHORIZED` if malformed).
   - Spreads optional filters **before** `ownerId` so caller-supplied properties can never replace `ownerId`.

### Planned Module Integration Example

Future services (infrastructure inventory, dependencies, incidents, events, and RCA reports) should enforce ownership directly in MongoDB queries rather than fetching globally and filtering in JavaScript:

```ts
// Single-resource read / update / delete (planned pattern)
const ownerId = getAuthenticatedUserId(req);
const filter = buildOwnedResourceFilter(req.params.id, ownerId);
const resource = await ResourceModel.findOne(filter);
if (!resource) {
  throw new AppError("Infrastructure resource not found", 404, "RESOURCE_NOT_FOUND");
}

// Collection listing (planned pattern)
const listFilter = buildOwnedScopeFilter(ownerId, { status: query.status });
const resources = await ResourceModel.find(listFilter);
```

Returning `404 RESOURCE_NOT_FOUND` when `{ _id, ownerId }` matches nothing avoids disclosing whether a resource ID exists under another user's account.

---

## 5. Session Invalidation & Account Isolation

- Each user's sessions are isolated by `sub` (`User._id`) and `tokenVersion`.
- Logging out increments `tokenVersion` solely for that account (`{ _id: claims.sub, tokenVersion: claims.tokenVersion }`), leaving all other users' active sessions untouched.
- Deactivating (`isActive: false`) or deleting a user account immediately blocks subsequent `requireAuth` checks with `401 UNAUTHORIZED`.
- Database connectivity outages during `requireAuth` or active `logout` return `503 SERVICE_UNAVAILABLE` (or `500` on mid-query failure), never `401`.

---

## 6. Required Authentication Request Headers

For state-changing authenticated or auth requests from the React frontend (`http://localhost:5173` -> `http://localhost:5000`):

- `credentials: "include"` (`withCredentials: true`) so the browser sends `infralens_session`.
- `X-Requested-With: XMLHttpRequest` on `POST`/`PUT`/`PATCH`/`DELETE` routes protected by `csrfProtection`.
- `Content-Type: application/json` for JSON payloads.

---

## 7. Known Limitations

- Single-owner workspace model only; shared team workspaces, admin roles, and organization RBAC are intentionally out of scope.
- `logout` invalidates all sessions for an account globally via `tokenVersion` rather than individual per-device tokens.
- Domain resource models and ownership routes remain to be implemented in subsequent milestones.

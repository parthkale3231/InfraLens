# InfraLens Authentication & Session Architecture

This document covers the authentication and user management implementation for the InfraLens REST API (`/api/v1/auth`).

---

## 1. Authentication Sequence

```mermaid
sequenceDiagram
    autonumber
    participant Client as React Frontend (localhost:5173)
    participant Sec as RateLimit + CSRF + JSON Guards
    participant Auth as Auth Controller & Service
    participant DB as MongoDB (UserModel)

    Client->>Sec: POST /api/v1/auth/login (Origin + X-Requested-With + JSON)
    Sec->>Auth: Forward validated request
    Auth->>DB: findOne({ email }).select("+passwordHash")
    DB-->>Auth: User document (or null)
    Auth->>Auth: Argon2id verifyPassword() (or dummy hash work)
    Auth->>DB: updateOne({ _id }, { $set: { lastLoginAt } })
    Auth->>Auth: Sign HS256 JWT (sub, tokenVersion, iss, aud, iat, exp)
    Auth-->>Client: 200 OK + Set-Cookie (HttpOnly, SameSite=Lax) + SafeUserDto
```

---

## 2. Endpoints & Workflows

### 2.1 Register (`POST /api/v1/auth/register`)

1. Protected by `registerRateLimiter`, `requireJsonContentType`, and `csrfProtection`.
2. Validates `name` (2–80 chars, trimmed), `email` (trimmed, lowercased, valid email, max 254 chars), and `password` (12–128 chars, **not trimmed**), using `registerSchema` (`strictObject` rejects unexpected fields such as `role`, `passwordHash`, `tokenVersion`).
3. Checks for an existing email and handles concurrent unique-index `E11000` races as `409 EMAIL_ALREADY_EXISTS`.
4. Hashes the password with Argon2id (`memoryCost: 19456`, `timeCost: 2`, `parallelism: 1`).
5. Issues a signed HS256 JWT in an HTTP-only cookie and returns `201 Created`.

**Example Request:**

```bash
curl -i -X POST http://localhost:5000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -H "Origin: http://localhost:5173" \
  -H "X-Requested-With: XMLHttpRequest" \
  -d '{"name":"Parth Kale","email":"parth@example.com","password":"ExamplePassword123!"}'
```

**Example Response (`201 Created`):**

```json
{
  "success": true,
  "message": "Account created successfully",
  "data": {
    "user": {
      "id": "65f1a2b3c4d5e6f7a8b9c0d1",
      "name": "Parth Kale",
      "email": "parth@example.com",
      "createdAt": "2026-12-17T12:00:00.000Z"
    }
  },
  "timestamp": "2026-12-17T12:00:00.000Z"
}
```

### 2.2 Login (`POST /api/v1/auth/login`)

1. Protected by `loginRateLimiter`, `requireJsonContentType`, and `csrfProtection`.
2. Validates input with `loginSchema`.
3. Queries `UserModel` explicitly selecting `+passwordHash`. When the email does not exist, executes an Argon2id dummy verification to reduce timing differences.
4. Verifies `passwordHash` and `user.isActive === true`. Unknown emails, wrong passwords, and inactive accounts all return `401 INVALID_CREDENTIALS` (`"Invalid email or password"`).
5. Updates `lastLoginAt`, sets the HTTP-only session cookie, and returns `200 OK` with `SafeUserDto`.

### 2.3 Current User (`GET /api/v1/auth/me`)

1. Protected by `requireAuth` middleware.
2. Reads the `AUTH_COOKIE_NAME` cookie, verifies HS256 JWT signature/claims, checks database connectivity (`503 SERVICE_UNAVAILABLE` if down), loads the user (`isActive`, `tokenVersion`), and confirms `user.tokenVersion === claims.tokenVersion`.
3. Returns `200 OK` with `{ user: { id, name, email, createdAt } }` and `Cache-Control: no-store`.

### 2.4 Logout (`POST /api/v1/auth/logout`)

1. Protected by `requireOptionalJsonContentType` and `csrfProtection`.
2. If a valid session cookie is present, increments `tokenVersion` in MongoDB strictly for `{ _id: claims.sub, tokenVersion: claims.tokenVersion }`.
   - **Note:** Incrementing `tokenVersion` invalidates **all** active sessions for that user account.
   - If the database is unavailable while revoking a valid token, the endpoint returns `503 SERVICE_UNAVAILABLE` rather than falsely claiming server-side revocation.
   - Repeated logouts without a cookie or with an already-revoked/expired token safely clear the cookie and return `200 OK`.
3. Clears the authentication cookie using matching `httpOnly`, `secure`, `sameSite`, and `path` attributes.

---

## 3. Security Controls

### 3.1 Password Hashing (Argon2id)

Argon2id (`argon2.argon2id`) was chosen over bcrypt/PBKDF2 because it combines data-independent and data-dependent memory hardness (`memoryCost: 19456` KiB, `timeCost: 2`, `parallelism: 1`), resisting both GPU/ASIC brute-force attacks and side-channel cache attacks while letting `argon2` generate a unique random salt per password. `hashPassword` accepts any valid plaintext password (including strings resembling encoded hashes), while double-hashing prevention is enforced by invoking `hashPassword` strictly once during registration without Mongoose pre-save hashing hooks.

### 3.2 JWT Claims & Cookie Configuration

- **Algorithm allowlist:** Strictly `HS256` on both `jwt.sign` and `jwt.verify`.
- **Claims:** Only `sub`, `tokenVersion`, `iat`, `exp`, `iss`, and `aud` (validated via Zod). No passwords, hashes, or internal metadata are stored in tokens.
- **Cookie:** `httpOnly: true`, `secure: env.NODE_ENV === "production"`, `sameSite: "lax"`, `path: "/"`, `maxAge: env.JWT_EXPIRES_IN_SECONDS * 1000`, with no `Domain` attribute.
- **Same-site & HTTPS production assumption:** `SameSite=Lax` with `credentials: true` assumes the frontend and backend share the same site in production (for example, `app.example.com` and `api.example.com` behind HTTPS, or local `http://localhost:5173` and `http://localhost:5000`). In `NODE_ENV=production`, `Secure` cookies require TLS termination; cross-site top-level domains would require `SameSite=None; Secure` and are intentionally unsupported in this architecture.
- **Response caching:** The `/api/v1/auth` router sets `Cache-Control: no-store` on all authentication responses (including `401`/`403` errors).

### 3.3 CSRF & Content-Type Protection

- State-changing auth routes (`POST /register`, `POST /login`, `POST /logout`) validate `Origin` (and `Referer` fallback when `Origin` is absent) against `env.CLIENT_URL`.
- All state-changing auth routes require `X-Requested-With: XMLHttpRequest` (both browser and non-browser API clients must supply this header).
- `POST /register` and `POST /login` require `Content-Type: application/json`, blocking simple HTML form submissions (`application/x-www-form-urlencoded`, `text/plain`).

### 3.4 Rate Limiting

- `express-rate-limit` enforces `10` requests per `15` minutes in development/production (`100` in automated tests) on `/register` and `/login`, returning `429 RATE_LIMIT_EXCEEDED`.
- `trust proxy` remains disabled so arbitrary `X-Forwarded-For` headers are not trusted.
- **Single-instance note:** The in-memory store is suitable for this single-instance assessment deployment (no Redis is used at this stage).

---

## 4. Environment Variables

| Variable                 | Required               | Default             | Purpose                               |
| ------------------------ | ---------------------- | ------------------- | ------------------------------------- |
| `JWT_SECRET`             | **Yes** (min 32 chars) | None                | HS256 signing secret                  |
| `JWT_EXPIRES_IN_SECONDS` | No                     | `28800` (8h)        | JWT & cookie lifetime (`60`–`604800`) |
| `JWT_ISSUER`             | No                     | `infralens-api`     | Expected `iss` claim                  |
| `JWT_AUDIENCE`           | No                     | `infralens-client`  | Expected `aud` claim                  |
| `AUTH_COOKIE_NAME`       | No                     | `infralens_session` | Session cookie name                   |

Generate a local `JWT_SECRET` without printing production secrets:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

---

## 5. Error Codes

| HTTP Status | Error Code               | Trigger                                                      |
| ----------- | ------------------------ | ------------------------------------------------------------ |
| `400`       | `VALIDATION_ERROR`       | Zod schema failure or unexpected fields                      |
| `401`       | `INVALID_CREDENTIALS`    | Wrong password, unknown email, or inactive user              |
| `401`       | `UNAUTHORIZED`           | Missing, invalid, expired, or revoked session cookie         |
| `403`       | `CSRF_ORIGIN_FORBIDDEN`  | Mismatched `Origin` or `Referer`                             |
| `403`       | `CSRF_HEADER_MISSING`    | Missing or invalid `X-Requested-With` header                 |
| `409`       | `EMAIL_ALREADY_EXISTS`   | Duplicate email on registration                              |
| `415`       | `UNSUPPORTED_MEDIA_TYPE` | Non-JSON `Content-Type` on auth endpoints                    |
| `429`       | `RATE_LIMIT_EXCEEDED`    | Auth rate limit exceeded                                     |
| `503`       | `SERVICE_UNAVAILABLE`    | Database unavailable during `requireAuth` or active `logout` |

---

## 6. Frontend Integration Requirements

Browser clients (`fetch` / Axios) calling `/api/v1/auth/*` must:

1. Include `credentials: "include"` (`withCredentials: true`) so HTTP-only cookies are sent and stored.
2. Send `"X-Requested-With": "XMLHttpRequest"` on `POST` requests (`/register`, `/login`, `/logout`).
3. Send `"Content-Type": "application/json"` with JSON bodies on `/register` and `/login`.
4. Never store authentication tokens in `localStorage` or `sessionStorage`.

---

## 7. Security Limitations

- `logout` invalidates all sessions for the user via `tokenVersion` rather than individual refresh-token session records.
- In-memory `express-rate-limit` counters reset on process restart and do not synchronize across horizontally scaled replicas.
- Email verification, password reset flows, and MFA are not part of this foundation milestone.
- For resource-level ownership enforcement and future module integration, see [Authorization & Ownership Architecture](AUTHORIZATION.md).

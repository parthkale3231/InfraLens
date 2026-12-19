# InfraLens

A cloud infrastructure management and incident investigation platform featuring interactive dependency mapping, automated root cause analysis and failure impact assessment using the MERN stack.

## Technology Stack

| Layer        | Technology              |
| ------------ | ----------------------- |
| Frontend     | React, Vite, TypeScript |
| Backend      | Node.js, Express.js     |
| Database     | MongoDB, Mongoose       |
| Validation   | Zod                     |
| Code Quality | ESLint, Prettier        |
| CI           | GitHub Actions          |

## Project Structure

- `client/` — React frontend
- `server/` — Express REST API
- `shared/` — Shared schemas and TypeScript types
- `e2e/` — Standalone Chromium + Express + isolated `MongoMemoryServer` verification runner
- `docs/` — Engineering documentation
- .github/ — Workflows and repository templates

## Local Development

### Prerequisites

- Node.js 24
- npm 10 or higher
- Git

### Installation

```bash
git clone https://github.com/parthkale3231/InfraLens.git
cd InfraLens
npm ci
```

### Environment Configuration

Create server/.env using server/.env.example.

### Start Development Servers

```bash
npm run dev
```

| Service         | URL                                       |
| --------------- | ----------------------------------------- |
| Frontend        | http://localhost:5173                     |
| Backend         | http://localhost:5000                     |
| Health API      | http://localhost:5000/api/v1/health       |
| Liveness        | http://localhost:5000/api/v1/health/live  |
| Readiness       | http://localhost:5000/api/v1/health/ready |
| Auth API        | http://localhost:5000/api/v1/auth         |
| Resources API   | http://localhost:5000/api/v1/resources    |
| Cloud API       | http://localhost:5000/api/v1/cloud        |
| Incidents API   | http://localhost:5000/api/v1/incidents    |
| Simulations API | http://localhost:5000/api/v1/simulations  |

### Available Commands

| Command                | Purpose                                                                        |
| ---------------------- | ------------------------------------------------------------------------------ |
| npm run dev            | Start development servers                                                      |
| npm run build          | Build all workspaces                                                           |
| npm run lint           | Run ESLint                                                                     |
| npm run typecheck      | Validate TypeScript                                                            |
| `npm test`             | Run automated backend and client tests                                         |
| `npm run test:e2e`     | Run real Chromium E2E verification with isolated MongoMemoryServer             |
| `npm run test:e2e:aws` | Run real Chromium mocked-AWS integration E2E verification (isolated test mode) |
| `npm run format`       | Format source files                                                            |
| npm run verify         | Run typecheck, lint, format, test, and build                                   |

## Documentation

- [Infrastructure Inventory Management](docs/INFRASTRUCTURE.md)
- [AWS Cloud Integration (Read-Only)](docs/AWS_INTEGRATION.md)
- [AWS Cost Explorer Expenditure Analytics](docs/AWS_COST_ANALYTICS.md)
- [AWS CloudWatch Resource Monitoring](docs/AWS_MONITORING.md)
- [Dependency Mapping & Failure Impact](docs/DEPENDENCIES.md)
- [Incident Management & Lifecycle](docs/INCIDENTS.md)
- [Root Cause Analysis (RootLens)](docs/ROOT_CAUSE_ANALYSIS.md)
- [Failure Simulation & Recovery](docs/SIMULATIONS.md)
- [Authentication & Session Architecture](docs/AUTHENTICATION.md)
- [Authorization & Ownership Architecture](docs/AUTHORIZATION.md)
- [Health Checks](docs/HEALTH_CHECKS.md)
- [Graceful Shutdown & Lifecycle](docs/GRACEFUL_SHUTDOWN.md)
- [Frontend Architecture](docs/FRONTEND_ARCHITECTURE.md)
- [Frontend Authentication & Sessions](docs/FRONTEND_AUTHENTICATION.md)
- [Frontend Operations Dashboard & Resources](docs/FRONTEND_DASHBOARD.md)
- [Frontend Interactive Service Topology](docs/FRONTEND_TOPOLOGY.md)
- [Frontend Incident Management & Investigation](docs/FRONTEND_INCIDENTS.md)
- [Frontend RootLens Root Cause Analysis](docs/FRONTEND_ROOTLENS.md)
- [Frontend Failure Simulation & Recovery](docs/FRONTEND_SIMULATIONS.md)
- [Testing & CI Verification](docs/TESTING.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)

## Development Status

Initial application architecture and development
environment are under active development.

## AI-Assisted Development

See [AI Development Documentation](docs/AI_DEVELOPMENT.md).

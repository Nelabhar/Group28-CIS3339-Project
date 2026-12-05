# CIS 3339 Data Platform - Group 28

A MEVN web application for nonprofits and Community Health Workers. It manages
clients, events, services, and event attendance. The dashboard shows attendance
and client counts by ZIP code.

| Area | Technology | Guide |
| --- | --- | --- |
| Frontend | Vue 3, Vue Router, Pinia, Axios, Vite, Tailwind CSS | [Frontend README](CIS3339_Group28/frontend/README.md) |
| Backend | Node.js, Express, Mongoose, JWT, bcrypt | [Backend README](CIS3339_Group28/backend/README.md) |
| Database | MongoDB | [Database initialization](#2-install-and-initialize-the-backend) |

The [assignment requirements and rubric](CIS3339_Group28/Project-README.md)
define the grading criteria. The [Sprint 2 migration notes](CIS3339_Group28/SPRINT2-MIGRATION.md)
record the Vue Composition API work.

## Local setup

Use Node.js 18 or newer with npm, Git, and a running MongoDB server. The local
checks used Node.js 24 on Windows with MongoDB Community Server. The examples
below use PowerShell and `npm.cmd`. Use `npm` on other platforms.

### 1. Start MongoDB

Start the MongoDB Community Server service and confirm it listens at
`127.0.0.1:27017`. Use a dedicated database for this project. The backend example
targets `mongodb://127.0.0.1:27017/cis3339_group28`. Initialization creates the
collections and account index, with no manual collection setup.

### 2. Install and initialize the backend

From the repository root:

```powershell
Set-Location .\CIS3339_Group28\backend
npm.cmd install
if (-not (Test-Path -LiteralPath .env)) {
    $orgId = node -p "require('node:crypto').randomBytes(12).toString('hex')"
    $jwtSecret = node -p "require('node:crypto').randomBytes(32).toString('hex')"
    Get-Content -LiteralPath .env.example | ForEach-Object {
        $_ -replace '^ORG_ID=$', "ORG_ID=$orgId" -replace '^JWT_SECRET=$', "JWT_SECRET=$jwtSecret"
    } | Set-Content -LiteralPath .env -Encoding ascii
}
```

Review the database name and the browser origin before running initialization.
Use the same organization ID and signing secret when starting the backend.
If you already have a local configuration, the command above leaves it in
place. Supply a dedicated grading connection and secret privately when using
an instructor-approved remote database.

| Backend setting | Meaning |
| --- | --- |
| `MONGO_URL` | Required. MongoDB URI with an explicit application database name. |
| `ORG_ID` | Required. A 24-character hexadecimal ObjectId for this backend instance. |
| `JWT_SECRET` | Required. A long random value for signing and verifying JWTs. Keep it private. |
| `PORT` | Backend HTTP port. Defaults to `3000`. |
| `CORS_ORIGIN` | The exact browser origin allowed to call the backend. Defaults to `http://localhost:5173`. Include the scheme and port, with no trailing slash. |
| `ORG_NAME` | Optional. Name to use when creating a new organization. |
| `SEED_VIEWER_USERNAME`, `SEED_VIEWER_PASSWORD`, `SEED_EDITOR_USERNAME`, `SEED_EDITOR_PASSWORD` | Optional demo account overrides. Leave unset for the grading defaults below. |

```powershell
npm.cmd run db:init
npm.cmd start
```

`npm.cmd run dev` starts the backend with automatic restarts. Once it is
running, open `http://localhost:3000/health`. With a connected database, the
endpoint returns HTTP 200 and `{"status":"ok","db":"connected"}`.

`db:init` fills missing sample records and preserves existing records,
passwords, and registrations on reruns. `npm run seed` is a compatibility
alias. Initialization has no reset or deletion mode. If an existing demo
account has a different role or password, initialization reports the conflict
and exits nonzero while preserving the account. Use a dedicated fresh
database for a standard grading run.

| Demo username | Demo password | Role |
| --- | --- | --- |
| `user` | `user` | Viewer |
| `admin` | `admin` | Editor |

These are public demonstration accounts for a dedicated local or grading
database.

### 3. Install and run the frontend

From the repository root in a second terminal:

```powershell
Set-Location .\CIS3339_Group28\frontend
npm.cmd install
if (-not (Test-Path -LiteralPath .env)) { Copy-Item .env.example .env }
```

Set `VITE_ROOT_API` in the frontend environment to the backend's API base
URL, such as `http://localhost:3000`, then start Vite:

```powershell
npm.cmd run dev -- --host localhost --port 5173 --strictPort
```

Open `http://localhost:5173/login` and sign in with a demo account.
`CORS_ORIGIN` must match the scheme, host, and port of the frontend page.
If you use `http://127.0.0.1:5173`, configure that
exact origin and restart the backend. Restart Vite after changing its
development environment.

## Production build and local verification

With the backend running and `VITE_ROOT_API` set for the intended API, stop
the frontend development server and run these commands from
`CIS3339_Group28/frontend`:

```powershell
npm.cmd run build
npm.cmd run serve -- --host localhost --port 5173 --strictPort
```

Vite writes the production files to `frontend/dist` and its preview command
serves that build. The same origin above lets the backend's default CORS
configuration serve both local development and preview. If you choose a
different preview port or host, update `CORS_ORIGIN` and restart the backend.
Vite embeds `VITE_ROOT_API` when it builds. Rebuild when the API URL changes.

**Verified locally at `b72db71`:** The production build exited successfully.
Preview served the root page, JavaScript assets, and the same SPA entry
document for a nested `/clientdetails/:id` request. Chromium signed in as
both roles against the real local backend, loaded dashboard data, and
fetched client details. Refreshing the nested page reached Vue Router but
redirected to login because session restoration is still pending.

**Public hosting remains unverified.** If required by the instructor, serve
`dist` on a static host that rewrites Vue Router navigation paths to
`index.html` while serving actual assets normally. Set the frontend's
build-time API URL to the deployed backend URL, allow the actual frontend
origin in backend CORS, and verify nested refresh and authenticated requests
on that host. Record the actual host configuration and URLs for submission.
The project requires a production-build demo and allows it to be served
locally if the instructor does not require public deployment.

## Implemented backend requirements and tests

| Requirement | Implementation |
| --- | --- |
| S1 | Signed, expiring JWTs carry the organization claim. Resource reads require authentication, writes require the editor role, and database operations filter by the authenticated tenant. Dashboard feeds are protected and CORS permits one configured origin. |
| B1 | Registration and deregistration validate both resources and use atomic attendee-array updates. Repeated requests return HTTP 200 with `Already registered` or `Not registered`. |
| B2 | Errors use `{"error":"Descriptive message"}`. Unexpected failures return a generic error. Public `GET /health` reports Mongoose connection state. |
| D1 | `npm run db:init` validates configuration and repeatably initializes collections, indexes, the organization, demo accounts, and sample relationships. Grading configuration delivery remains a separate submission item. |

With local MongoDB running, from `CIS3339_Group28/backend`:

```powershell
npm.cmd test
```

The Phase 5 regression run at `b72db71` passed **44 tests**: 13 S1, 13 B1,
10 B2, and 8 D1. The tests use disposable loopback databases and clean up
their fixtures. They exercise the backend API and initialization.
See the [backend API contract](CIS3339_Group28/backend/README.md#s1-api-contract)
for endpoint behavior and integration details.

## Known limitations and grading handoff

- **Backend:** Tokens keep their role and tenant claims until expiry.
  There is no server-side revocation. Client deletion can race with a
  registration across collections. Existing demo accounts with conflicting
  roles or passwords need a separate resolution or a fresh grading database.
- **Frontend:** F2-F4 remain open. Centralized API error handling, shared
  tables, session restoration, editor route checks, and dashboard clearing on
  logout require teammate work. The backend still denies unauthorized writes.
- **Grading configuration:** Only environment examples are tracked. The
  assignment requests committed backend and frontend grading environment files.
  Confirm the instructor-approved delivery process and supply a dedicated
  grading database, signing secret, frontend API URL, exact CORS origin, and
  required demo accounts. Keep real credentials out of the README, PDF,
  screenshots, and video.
- **Submission:** Confirm the repository link, technical PDF, AI-use appendix,
  10-15 minute video, peer evaluation, and public URLs if required in Canvas.
  The video needs the initialization command, both roles, a denied viewer
  action, tenant isolation, the client/event/service workflows, and the
  production build running. Backend test evidence is available. A frontend
  test command is still outstanding if the group pursues the testing bonus.

## AI usage and verification summary

Jose-Vsqz owned the backend work and directed implementation of S1, B1, B2,
and D1. ChatGPT-assisted planning organized the repository review, mapped the
assignment requirements to phases, and identified integration and submission
gaps. Codex inspected the code, implemented the backend changes and tests
under the author's direction, and prepared documentation for review.

Codex ran the automated regression tests on disposable local MongoDB
databases, checked HTTP responses and attendee counts, verified initialization
and both demo logins, and ran a local production build and Chromium smoke
check. The backend author separately performed manual browser and API
verification and approved the phases before commits. The group chose direct
commits to `main`. Codex checked diffs, synchronized with `origin`, and
prepared scoped commits after approval. The author handled manual pushes.
Use this summary as the backend contribution to the submission appendix
and add the other team members' own tooling and verification details there.

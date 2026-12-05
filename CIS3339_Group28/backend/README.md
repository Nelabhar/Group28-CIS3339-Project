# Backend

The Data Platform API uses Node.js, Express, Mongoose, and MongoDB.

## Local setup

Use Node.js 18 or newer, npm, and a running MongoDB server. For local
development, start the MongoDB Community Server service and use
`127.0.0.1:27017` with a dedicated project database.

From the repository root in PowerShell:

```powershell
Set-Location .\CIS3339_Group28\backend
npm.cmd install
if (-not (Test-Path -LiteralPath .env)) { Copy-Item .env.example .env }
```

For a fresh configuration, fill in `.env` using the table below. Generate
the organization ID and signing secret locally. These PowerShell commands
capture the generated values without printing them. If you use these
session values instead of editing `.env`, initialize and start the API
from the same terminal.

```powershell
$env:ORG_ID = node -p "require('node:crypto').randomBytes(12).toString('hex')"
$env:JWT_SECRET = node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

Generate these values once for a fresh setup and keep the same organization
ID for later starts and reruns. For later terminals, set the same values in
the ignored local `.env` or provide them through the host's environment.

| Variable | Purpose |
| --- | --- |
| `MONGO_URL` | Required MongoDB connection string with an explicit application database. The local example selects the `cis3339_group28` database. |
| `PORT` | API port, defaulting to `3000`. |
| `ORG_ID` | Required 24-character ObjectId for the organization served by this instance. Login looks up accounts in this organization. |
| `JWT_SECRET` | Required signing secret. Use a long, random value and keep it in local configuration or the host environment. |
| `CORS_ORIGIN` | The one permitted browser origin, including scheme and port and without a trailing slash. Defaults to `http://localhost:5173`. |
| `ORG_NAME` | Optional name for a newly created organization. Existing names are preserved. |
| `SEED_VIEWER_USERNAME`, `SEED_VIEWER_PASSWORD`, `SEED_EDITOR_USERNAME`, `SEED_EDITOR_PASSWORD` | Optional demo account overrides. Leave unset for the required grading accounts. |

Use a fresh, dedicated grading database for the documented demo credentials.
A remote MongoDB URI in either standard or SRV format can also be used.
Specify the database name in the URI and use an account authorized to
create collections and indexes and to read and write project records.
Provide real connection settings and signing secrets through the team's
approved grading channel or through environment variables.

```powershell
npm.cmd run db:init
npm.cmd start
```

`npm run dev` starts the backend with automatic restarts. With the default
port, open `http://localhost:3000/health` to verify the API. For the existing
frontend, set its local `VITE_ROOT_API=http://localhost:3000`, install its
dependencies from the frontend directory, and run `npm run dev` there.
If opening the frontend at `http://127.0.0.1:5173`, set `CORS_ORIGIN` to
that exact origin and restart the API. A browser origin using `localhost`
and one using `127.0.0.1` are distinct.

## MongoDB Atlas setup

Use the dedicated `cis3339_group28` application database. Configure an Atlas
database user with `readWrite` scoped to that database. The initializer needs
to create collections and indexes and insert missing records. The app uses
the same database identity for its resource reads and writes. Atlas database
credentials are separate from the application's editor and viewer logins.
The prepared connection was verified to have only the database-scoped
`readWrite` role. [Atlas database-user setup](https://www.mongodb.com/docs/atlas/security-add-mongodb-users/)

In Atlas, go to **Database & Network Access → IP Access List**. Allow the
public egress IP or approved CIDR range of the machine that runs Express.
For a local grading run this is the professor's machine or its network
gateway. For a hosted backend this is the host's egress address. Confirm
outbound TCP access to the Atlas members on port 27017. The team verified
its own connection. Access from the professor's network has not been
tested. [Atlas IP access list](https://www.mongodb.com/docs/atlas/security/ip-access-list/)

### Temporary grading IP access

| Setting | Value |
| --- | --- |
| IP access range | `0.0.0.0/0` |
| Access type and duration | Temporary, one week |
| Activation date | December 5, 2026 |
| Expected automatic expiration | December 12, 2026 |
| Purpose | Instructor grading and team access |

While the entry is active, Atlas accepts connection attempts from any
public IPv4 address. A connection still requires valid database
credentials. The application database user has `readWrite` permissions
restricted to `cis3339_group28`. The exact expiration time is governed by
the Atlas dashboard. When the entry expires, the database and its stored
records remain in place.

For a connection timeout, check **Database & Network Access → IP Access
List** and confirm that an active entry covers the backend machine's public
egress IP. If the grading entry expired, the project administrator can
renew access or create a temporary entry for the grading IP. Wait for
Atlas to show it as active, run `npm.cmd start` again, and verify
`GET /health` returns HTTP 200 with `"db":"connected"`. Restoring network
access does not require rerunning `db:init`.
[Atlas IP access list](https://www.mongodb.com/docs/atlas/security/ip-access-list/)

Copy the URI from Atlas **Connect → Drivers** into the ignored backend
`.env` as plain text. Select the `cis3339_group28` database and preserve the
Atlas-generated connection options. URI-encode any reserved characters in
the database password. If the resolver refuses the SRV lookup
(`querySrv ECONNREFUSED`), obtain the standard, non-SRV driver URI from
Atlas using the standard or legacy URI option. Retain TLS, the replica-set
name, and the authentication source. The standard URI worked here with
default Windows DNS and normal backend startup. [Atlas connection troubleshooting](https://www.mongodb.com/docs/atlas/troubleshoot-connection/)

The prepared Atlas grading database is already initialized. Start it with
`npm.cmd start` using the submitted backend `.env`. On a fresh, authorized
database, verify the database target and `ORG_ID`, then run
`npm.cmd run db:init` before starting the API. The command is repeatable and
preserves existing records. Submit only the prepared backend and frontend
environment files privately through the instructor-approved Canvas process.
The [grader runbook](../../README.md#atlas-grading-runbook) includes the
frontend install, build, and run commands.

### Repeatable initialization

`npm run db:init` creates the five collections and an organization-and-username
unique index for users that have an organization and username. It creates
the configured organization, two bcrypt-hashed demo accounts
(`user` / `user` as viewer and `admin` / `admin` as editor), three services,
five clients, and four events with eight attendee references. These are
demonstration accounts for a dedicated demo or grading database.

Reruns preserve existing data and credentials. The initializer uses stable
organization-scoped identifiers for new fixtures. It recognizes older
fixtures by client email and service or event name in that organization,
so a partially initialized database can fill in the missing records
without editing the existing ones. Existing event dates, relationships, and
edits are preserved. If multiple old records match one fixture, the
initializer reports the ambiguity rather than choosing among them.
Existing duplicate usernames within an organization must be resolved
before the unique index can be created.

If an existing demo account has a different role or password, initialization
reports the conflict and exits nonzero after filling missing fixtures. It
preserves the existing account. Use a fresh database for the standard
grading logins in that case. The initializer reports created and existing
records and returns nonzero on configuration or database errors.

`npm run seed` remains a compatibility alias for `npm run db:init`. The
old `--reset` option is rejected. The initializer has no deletion mode.

## S1 API contract

- `POST /users/login` still returns `{ token }` on success. The HS256 JWT
  includes `name`, `role`, `orgId`, and expiry. Incorrect usernames and
  passwords both return HTTP 400 and `{ "error": "Invalid username or password" }`.
- Send `Authorization: Bearer <token>` on all client, event, and service
  requests, including `GET /clients/byzip` and `GET /events/attendance`. Both
  roles can read. Mutations require the editor role. Missing, invalid, expired,
  and pre-S1 tokens return 401. Authenticated non-editors receive 403 on writes.
- Keep `GET /org` available before login for instance branding. It returns
  the configured organization name. Load the dashboard feeds after login and
  rerun those requests whenever the session changes. On 401, clear the
  session and prompt for login. Existing Axios token handling and successful
  response shapes can be retained.
- Resource lookups outside the authenticated organization return 404. Event
  service and attendee references are checked against the authenticated
  organization. Event updates ignore echoed attendee arrays. Use the existing
  registration and deregistration routes for attendance changes.
- Clients may belong to multiple organizations. The API returns only the
  caller's membership in client responses. A shared client is readable and
  can be registered by member organizations, but edits and deletes are
  rejected because those changes would affect other organizations.
- CORS controls browser access to responses. API authentication and role
  checks apply independently of the browser's Origin header.

## B1 event registration

Use `PUT /events/register?event=<eventId>&client=<clientId>` and
`PUT /events/deregister?event=<eventId>&client=<clientId>` with an editor
bearer token. Both IDs must be 24-character hexadecimal MongoDB ObjectIds.
Invalid IDs return 400. A missing client or event, or one outside the
authenticated organization, returns 404. The B2 error envelope applies.

| Outcome | HTTP status | JSON response |
| --- | --- | --- |
| New registration or successful removal | `200` | `{ "eventId": "...", "clientId": "..." }` |
| Client already registered | `200` | `{ "message": "Already registered" }` |
| Client already absent | `200` | `{ "message": "Not registered" }` |

The paths, methods, and query parameters are unchanged. Axios callers can
refresh the event and client lists after any 200 response. For toasts use
`response.message` when present and a local success string for a returned
link. In particular, `clientdetails.vue` currently passes deregistration's
response directly to the toast and now receives an object. Read B2 failures
from `error.response?.data?.error`.

The attendee array lives on the event. Registration uses atomic
`$addToSet`, and deregistration uses atomic `$pull`. Each response is
based on the event's pre-update attendee array from that same write.
Creating an event with an attendee list validates client membership and
deduplicates IDs. Updating an event does not rewrite attendance.
Deregistration also removes any older duplicate copies of the same link.

Editors in an organization listed on a shared client can register that
client for their own events. Client deletion is blocked while the client
is registered in an event in its organization, and event deletion checks
for an empty attendee array in the same event-document operation.
Checking client membership or existing attendance still involves two
collections. A concurrent client deletion can race with an attendance
write or event creation on a standalone MongoDB server. These changes do
not migrate older attendee arrays or add cross-collection transactions.

## B2 errors and health

API errors return a JSON object with one human-readable `error` field.
For example, an authenticated request for a nonexistent client returns
HTTP 404 and `{ "error": "Client not found" }`. Unexpected failures return
HTTP 500 and `{ "error": "Internal server error" }`. Error responses do not
include stack traces, request bodies, or database internals.

| HTTP status | Use |
| --- | --- |
| `400` | Invalid input, including malformed JSON, bad ObjectIds, missing required fields, and incorrect login credentials. |
| `401` | Missing, invalid, or expired bearer token on a protected route. |
| `403` | The authenticated role cannot perform the requested operation. |
| `404` | Unknown endpoint or resource unavailable to the caller. |
| `406` | The existing client deletion rule rejects deletion while the client is registered for an event. |
| `413` / `415` | Request body too large or unsupported encoding or character set. |
| `500` | An unexpected server failure. |

Frontend API helpers should read `error.response?.data?.error` before showing
a toast or inline message. In particular, the login helper currently reads
`response.data.message` on HTTP 400. Helpers that throw `response.data` should
extract the `error` string so the UI receives a message instead of an object.
The login success body and other existing success responses are unchanged.

`GET /health` is public. It returns HTTP 200 with
`{ "status": "ok", "db": "connected" }` while Mongoose is connected, or the
same shape with `"db": "disconnected"` when the HTTP server is running
without a database connection. This checks Mongoose connection state.
The normal startup command still waits for the initial MongoDB connection
before opening the HTTP port.

## Verify locally

With MongoDB listening at `127.0.0.1:27017`, run `npm test` in this directory.
The S1 suite creates and drops a randomly named
`cis3339_group28_s1_*` test database, uses two organization fixtures, and
starts the Express app on an ephemeral loopback port. The B2 suite uses
a separate randomly named `cis3339_group28_b2_*` database, and the B1 suite
uses `cis3339_group28_b1_*`. The D1 suite uses `cis3339_group28_d1_*` and
runs the real initializer against those disposable databases. None of
the suites use `MONGO_URL` from the development environment.

The Phase 5 regression run at `b72db71` passed all 44 backend tests
(13 S1, 13 B1, 10 B2, 8 D1). The
[root setup guide](../../README.md#production-build-and-local-verification)
records the separate production preview check against a real local backend.

With the backend running on port 3000:

```powershell
curl.exe -i http://localhost:3000/health
curl.exe -i http://localhost:3000/clients
curl.exe -i http://localhost:3000/unknown
```

Expect HTTP 200, 401, and 404, respectively. The latter two should return
the JSON error envelope.

For a manual check, start the API and Vite with the configured frontend
origin. Log in as the viewer and confirm list/detail requests succeed. In an
API client, use the viewer token with an existing mutation endpoint and
expect 403. Repeat with an editor on disposable local data and expect success.
Verify a dashboard request without a bearer token returns 401, then retry
with a newly issued token. Use the automated fixtures for two-organization
checks.

## Template API reference

The inherited Postman collection documents the original endpoints. Use the
contracts above for current authentication, CORS, organization scoping,
errors, and health.

<https://documenter.getpostman.com/view/25012176/2s9Y5Zv1xz>

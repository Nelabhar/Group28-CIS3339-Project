# Backend

The Data Platform API uses Node.js, Express, Mongoose, and MongoDB.

## Local setup

From this directory, run `npm install` and use an existing ignored `.env`
file or copy `.env.example` to `.env` and fill in the local values.

| Variable | Purpose |
| --- | --- |
| `MONGO_URL` | MongoDB connection string, including the database name. For Phase 0, use `mongodb://127.0.0.1:27017/cis3339_group28`. |
| `PORT` | API port, defaulting to `3000`. |
| `ORG_ID` | 24-character ObjectId for the organization served by this instance. Login looks up accounts in this organization. |
| `JWT_SECRET` | Long, random signing secret. Keep it in local configuration and out of Git. |
| `CORS_ORIGIN` | The one permitted browser origin, including scheme and port and without a trailing slash. Defaults to `http://localhost:5173`. |

Run `npm run seed` if the local development database still needs sample data.
Run `npm start` to start the API, or `npm run dev` for automatic restarts.
If opening the frontend at `http://127.0.0.1:5173`, set `CORS_ORIGIN` to
that exact origin and restart the API. A browser origin using `localhost`
and one using `127.0.0.1` are distinct.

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
uses `cis3339_group28_b1_*`. None of the suites use `MONGO_URL` from the
development environment.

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

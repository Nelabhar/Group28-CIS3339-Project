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
  passwords both return HTTP 400 and `{ "message": "Invalid username or password" }`.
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

## Verify locally

With MongoDB listening at `127.0.0.1:27017`, run `npm test` in this directory.
The S1 suite creates and drops a randomly named
`cis3339_group28_s1_*` test database, uses two organization fixtures, and
starts the Express app on an ephemeral loopback port. It never uses
`MONGO_URL` from the development environment.

For a manual check, start the API and Vite with the configured frontend
origin. Log in as the viewer and confirm list/detail requests succeed. In an
API client, use the viewer token with an existing mutation endpoint and
expect 403. Repeat with an editor on disposable local data and expect success.
Verify a dashboard request without a bearer token returns 401, then retry
with a newly issued token. Use the automated fixtures for two-organization
checks.

## Template API reference

The inherited Postman collection documents the original endpoints. Use the
S1 contract above for authentication, CORS, and organization scoping.

<https://documenter.getpostman.com/view/25012176/2s9Y5Zv1xz>

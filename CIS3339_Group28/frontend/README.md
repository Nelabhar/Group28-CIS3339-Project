# Data Platform Frontend

The frontend uses Vue 3, Vue Router, Pinia, Vite, Tailwind CSS, and Vuelidate.
See the [root setup guide](../../README.md#local-setup) to start MongoDB,
initialize the backend, and create the demo accounts.

## Local development

From this directory in PowerShell:

```powershell
npm.cmd install
if (-not (Test-Path -LiteralPath .env)) { Copy-Item .env.example .env }
```

Set `VITE_ROOT_API` in the local frontend environment to the API base URL,
such as `http://localhost:3000`. Start the backend first, then run:

```powershell
npm.cmd run dev -- --host localhost --port 5173 --strictPort
```

Open `http://localhost:5173/login`. The backend's `CORS_ORIGIN` must match
that browser origin exactly. If you open Vite at `http://127.0.0.1:5173`,
use that origin in the backend configuration instead and restart the
backend.

## Production preview

Stop the development server before reusing its port:

```powershell
npm.cmd run build
npm.cmd run serve -- --host localhost --port 5173 --strictPort
```

The build writes `dist` and embeds `VITE_ROOT_API`. Rebuild after changing
the API URL. Vite preview locally serves `index.html` for Vue Router
history paths such as `/clientdetails/:id`. The Phase 5 check verified
that fallback and authenticated access to the local backend. The current
frontend redirects to login on a protected route refresh because session
restoration is still open.

A public static host needs its own rewrite rule for SPA navigation paths.
The [root guide](../../README.md#production-build-and-local-verification)
distinguishes the verified local check from the public hosting work.

## Backend integration

See the [backend API contract](../backend/README.md#s1-api-contract) for
protected dashboard calls, editor-only mutations, the JSON error envelope,
and the repeat-safe registration responses. F2-F4 remain frontend work,
including the request composable, shared data table, and session restore.

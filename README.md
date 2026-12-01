# FORGE

FORGE is a personal project for learning and building an AI agent platform. It provides a local console for configuring agents and inspecting their model calls, tool actions, approvals, and saved results. It is under active development and is not ready for public production use.

## What works today

- Workspaces, agents, and immutable agent versions.
- OpenAI, Gemini, and a fake backend for testing without API charges.
- Queued execution, retries, cancellation, checkpoints, and follow-up conversations.
- Registered built-in tools and connected MCP tools with validation and approvals.
- Model fallback, passive availability tracking, and estimated text costs.
- Optional PDF, text, and Markdown knowledge documents, selected per agent version.

Workspace sign-in is available for a workspace operator. Multi-user roles, evaluations, release gates, and deployment/rollback management are still planned.

## Architecture

The Next.js console calls a FastAPI backend. SQLAlchemy and Alembic manage PostgreSQL, which stores configuration and durable execution records. A separate Python worker executes runs; Redis supports coordination. FORGE owns its execution loop and tool authorization. LangGraph and Qdrant are not required.

Directories: `src/forge/` contains backend modules, `web/` contains the console, `migrations/` contains database migrations, `tests/` contains backend tests, and `examples/` contains example integrations.

## Run locally

### Docker setup

Docker builds a web image and a shared Python image. Compose starts separate
containers from them. The browser opens the web container on port 3000. It
proxies requests to the API, which records each run in PostgreSQL. A separate
worker picks up queued work through Redis, calls the selected model, and calls
approved MCP tools over the Compose network. The console reads results and
approval state through the API. The one-shot `migrate` service updates the
PostgreSQL schema before the API and worker start.

PostgreSQL, support replies, and demo reservations each use a named volume.
Replacing containers preserves those volumes. Redis is configured without
on-disk persistence. Run records and checkpoints live in PostgreSQL.

Install Docker with Compose v2 and start its engine. For your configured providers,
save the model keys and reviewer settings in root `.env`, then run:

```sh
./start
```

Open **http://localhost:3000**. The launcher loads root `.env` through Compose
interpolation, never by executing it. API and worker receive model credentials;
only the Google Places connector receives the Google key. Keys are not copied
into images. Existing shell variables take precedence over values in `.env`.
Set `FORGE_MODEL_BACKEND=routed` for real providers.

For a fresh checkout without keys, explicitly choose:

```sh
./start --demo
```

Demo mode uses fake model responses and clears model, Google and reviewer
credentials. It makes no paid model calls. Both modes build the frontend/backend,
start PostgreSQL and Redis, apply migrations, and start the worker and internal
Google Places, support, code inspection, and reservation MCP services.

In real mode, configure `FORGE_GOOGLE_PLACES_API_KEY` for restaurant lookups.
Discover and register the connector in Tools and select its tools on your agent
version. Tool approvals still require your reviewer credential. Missing provider
credentials are not replaced with simulated answers.

Docker uses its own database volume; your native workspaces and runs are not
automatically imported. Select or create a workspace in this database. Native
services on ports 3000, 8000, 5432 or 6379 must be stopped before starting Docker.
Under **Tools → Connect an MCP server**, choose `code` for Python inspection
or `restaurant-demo` for fictional reservations and waitlists. Register only the
tools your agent needs, then enable their revisions on its agent version.

- `./start --status`: inspect container status.
- `./start --stop`: stop containers while retaining database data.
- Run `./start` again after changes to rebuild and reload configuration.
- Do not use `down --volumes` unless you intend to delete the container database.
- Do not share `docker compose config` output: resolved configuration may contain keys.

The internal HTTP connector hosts are explicitly allowed through
`FORGE_MCP_HTTP_HOSTS`; other non-loopback HTTP hosts remain rejected by default.
MCP services have no published host ports. This remains a local stack,
not an authenticated public deployment. CI tests the explicit demo mode.

### Existing native macOS setup

For the existing native macOS development setup in this repository, start everything with:

```sh
./dev
```

Open **http://127.0.0.1:3000**. `./dev --check` reports which services are running.
The shortcut loads all private settings from the root `.env`: model keys, Google Places key,
database/Redis URLs, reviewer settings and MCP endpoints. This file is ignored by Git.
It uses the existing PostgreSQL data directory on port 55432 and Redis on 56379,
starts the API, worker, console, local MCP demos and Google Places connector, and avoids duplicating running services.
Ctrl+C stops processes it started; pre-existing services and PostgreSQL remain running.
Logs are under ignored `.tools/dev-*.log`. Reused services retain their old environment;
restart them after changing credentials. This shortcut does not install dependencies,
create a database, run migrations, or support a fresh machine without the setup below.

Requirements: Python 3.12+, uv, Node.js 22+, PostgreSQL 16, and Redis. Docker Compose can supply PostgreSQL and Redis; native installations also work.

```sh
uv sync --frozen --python 3.12
cp .env.example .env
```

Set the database and Redis URLs in `.env` for your installation. Use `FORGE_MODEL_BACKEND=fake` initially, and keep `FORGE_ENVIRONMENT=local` and `FORGE_EXECUTION_MODE=queued`.

```sh
# Optional: use the supplied local database/Redis containers.
docker compose up -d db redis
uv run alembic upgrade head
uv run uvicorn forge.main:create_app --factory --host 127.0.0.1 --port 8000
```

In another terminal, using the same backend configuration:

```sh
uv run python -m forge.durability.worker
```

Start the console in a third terminal:

```sh
cd web
npm ci
npm run dev
```

Open **http://127.0.0.1:3000**. Create a workspace, create an agent, save a version, and choose **Test version**. API documentation is at **http://127.0.0.1:8000/docs**. See the [console guide](web/README.md) for frontend configuration and tests.

Alternatively, `docker compose up --build --wait api` starts the containerized backend, migrations, worker, PostgreSQL, and Redis. Start the console separately. Compose defaults to the fake model backend.

## Models and tools

To use real models, configure `FORGE_MODEL_BACKEND=routed` and the server-side `FORGE_OPENAI_API_KEY` and/or `FORGE_GEMINI_API_KEY` in both API and worker environments. Choose an available provider model ID in the agent version. Restart backend processes after changing their environment. Never put API keys in frontend code or commit private environment files.

Register capabilities in **Tools**, then explicitly select their revisions on an agent version. The model may request a selected tool; FORGE validates and authorizes its execution. Customer lookup, transactions, tickets, and refunds are synthetic local demos. `inspect_python` inspects syntax without executing submitted code.

Queued runs support ordered fallback before the first successful model response. Reported costs are estimates: unknown charges stay unknown, and run budgets stop subsequent actions after observed costs reach the limit. They are not hard billing caps.

## MCP setup

### Workspace-managed connections

Sign in and go to **Tools → Connect an MCP server**. Select `support-workspace`
and click **Connect to workspace** to try a connection scoped to your workspace.
Discover and register its tools, then select those revisions on an agent version.

To offer a real integration, the platform operator adds the approved HTTPS MCP
endpoint to root `.env` and restarts the API and worker with `./start`:

```dotenv
FORGE_MCP_WORKSPACE_TEMPLATES='{"helpdesk":{"url":"https://helpdesk.example.com/mcp","requires_token":true}}'
```

Set `FORGE_MCP_ENCRYPTION_KEY` to the same private Fernet key for the API and
worker. Keep a secure backup of that key alongside the database recovery plan.
The workspace operator enters their own bearer token in the console. Discovery
and execution use that workspace's connection. Tool calls still follow the
existing approval policy. After replacing a token or reconnecting, discover and
register the new revisions and select them on a new agent version.

### GitHub Pull Requests and Linear

Docker includes two read-only, workspace-managed connections. Open
**Tools → Connect an MCP server** and choose a service:

- **GitHub Pull Requests** uses GitHub's hosted pull-request toolset. Enter a
  GitHub personal access token with read access to pull requests for the
  repositories the agent should see. Use it to build a PR summary or review
  assistant. [GitHub MCP setup](https://docs.github.com/en/copilot/how-tos/copilot-in-your-ide/customize-copilot/extend-copilot-with-tools-and-context/set-up-the-github-mcp-server)
- **Linear** uses Linear's read-only endpoint. Enter a Linear API key scoped to
  the teams the agent should see. Use it to build an issue triage or project
  status assistant. [Linear MCP setup](https://linear.app/docs/mcp)

Enter credentials only in the workspace console. Click **Discover tools** to
verify access, register the tools you want, and add them to an agent version.
FORGE's approval policy still applies to calls from those versions.

### Support triage sandbox on Docker

The Docker stack includes `support-sandbox`, a fictional help desk that uses no
Google credentials. Open **Tools → Connect an MCP server**, choose
`support-sandbox`, discover its tools, and register `read_ticket` and
`record_reply`. Create a Support Triage agent version and enable both tools.

Try asking the agent to read ticket `SUP-1001`, propose a reply, and record it
with a unique request key. Approve each requested tool call in the run inspector.
The sandbox stores approved replies in the `support_data` Docker volume. It sends
no customer messages. Reusing a request key with the same inputs returns the
same reply ID. Reusing it with different inputs returns a conflict.

For the included local code-inspection example:

```sh
uv run python examples/mcp_code_server.py
```

Configure both API and worker with:

```sh
export FORGE_MCP_SERVERS='{"code":{"url":"http://127.0.0.1:8040/mcp"}}'
```

Restart them, then use **Tools → Connect an MCP server** to discover and register capabilities. Endpoints are operator-configured; credentials stay server-side. External calls require approval. Configure `FORGE_APPROVAL_REVIEWER_TOKEN` (a random credential of at least 32 characters) and `FORGE_APPROVAL_REVIEWER_ID` (a UUID) on the API for the local reviewer flow. Keep these values private.

### Real restaurant opening hours (Google Places)

The `google-places` MCP connection exposes `search_restaurants` and `get_restaurant_hours`.
Enable Places API (New) and billing in Google Cloud, restrict the API key to that API,
and store it only in the ignored root `.env` alongside your model keys:

```sh
FORGE_GOOGLE_PLACES_API_KEY=your_private_key
```

`./dev` starts this server on port 8042. For manual startup use
`uv run python examples/mcp_google_places_server.py`. Add
`"google-places":{"url":"http://127.0.0.1:8042/mcp"}` to the API/worker's
`FORGE_MCP_SERVERS` JSON and restart them. The example server reloads its private key
file on each call. Discover and register its two tools in Tools, then select them on
a new agent version. All calls retain FORGE's operator approval requirement.

Suggested instructions: Find restaurants using a name and city. Ask which location the
customer means when results are ambiguous. Retrieve hours using the returned place ID.
Attribute answers to Google Maps with the returned link and preserve third-party
attributions. Missing hours mean unknown, not closed. Hours are local to the restaurant
and can change. Never claim these tools know live waitlists, seat availability, or can book.

Search returns at most five matches with a fixed Pro field mask; details request opening
hours/contact fields in the Enterprise tier. Google charges are separate from model costs
and are not included in FORGE's model budget. No photos, reviews, map embedding or wildcard
fields are requested. The adapter never accepts an arbitrary URL. This local integration
does not implement public deployment Terms/Privacy pages or a Google-data retention policy;
FORGE's normal tool/run records persist results. Review Google's Places attribution,
storage and applicable service terms before public deployment or extending retention.

### Local reservation simulation

Run this separate local business system in another terminal:

```sh
uv run python examples/mcp_restaurant_server.py
```

Add its endpoint alongside the code server in **both** API and worker environments, then restart those processes:

```sh
export FORGE_MCP_SERVERS='{"code":{"url":"http://127.0.0.1:8040/mcp"},"restaurant-demo":{"url":"http://127.0.0.1:8041/mcp"}}'
```

In **Tools → Connect an MCP server**, choose `restaurant-demo`, discover and register its six tools. Create a Restaurant Assistant and select those registered revisions on its version:

- `restaurant_details`: fictional restaurant rules and seating times.
- `check_availability`: remaining demo seats for a date and party size.
- `create_reservation`: save a demo booking, checking capacity at execution time.
- `join_waitlist`: save a waiting request; it does not reserve seats.
- `get_booking_status`: look up a reservation or waitlist ID returned by the server.
- `cancel_booking`: cancel either kind of entry, releasing booked seats.

Suggested agent instructions:

> You help with FORGE Demo Bistro, a fictional restaurant. State that bookings are simulated. Use restaurant_details for rules and check_availability for current slots; never invent availability. Ask for an explicit date and party size. Before creating or cancelling, ask the customer to confirm the exact details. Use fictional guest labels only. Reuse the same request_key for retries of an identical creation; use a new key for a new request. Report success only from the tool result and retain the returned ID. A waitlist entry is not a confirmed booking. Do not automatically retry a call with an unknown outcome.

Try: “Check availability for four people on [a date within 90 days] at 19:00.” Approve the exact tool requests in the run inspector, then follow up with a confirmed slot and fictional guest label. Allow enough run time for manual approvals. Customer confirmation is conversational guidance; FORGE's exact-payload operator approval is the enforced authorization boundary.

This is a loopback-only, single-restaurant simulator, not an OpenTable/Google Maps integration. SQLite stores its external demo business state in ignored `.tools/restaurant-demo.sqlite3`; FORGE still stores its own runs and approvals in PostgreSQL. Bookings survive server restarts. Concurrent bookings cannot exceed 12 seats per independent hourly slot. Duplicate request keys cannot create duplicate entries or change details. Waitlists have no automatic promotion, position estimate, or notifications. No new dependency or FORGE migration is needed.

The demo has no account authentication or workspace isolation: every workspace connected to this endpoint shares the same fictional restaurant. Do not use real guest data or expose it publicly. Real provider connections require provider access, account-scoped credentials and location mapping. Existing FORGE unknown-external-outcome rules still apply, even though this simulator supports duplicate creation keys.

## Knowledge documents

Open **Knowledge**, upload a `.pdf`, `.txt`, or `.md` file, and preview keyword matches. Create or clone an agent version, select its documents, and enable **Search documents**. Documents are optional; a code-review agent can use pasted code alone.

PostgreSQL stores immutable extracted passages. Search returns up to five passages from only the selected documents. Limits: 3 MB/file, 200,000 extracted characters, 50 PDF pages, and 20 documents/version. PDFs require selectable text and no password; OCR is not included. Text and Markdown must be UTF-8. Retrieval uses English keyword matching, not semantic similarity. Documents do not generate business API integrations.

## Verification

```sh
uv run ruff check .
uv run ruff format --check .
uv run pytest -q
```

Integration tests require `FORGE_TEST_DATABASE_URL` and, for durability tests, `FORGE_TEST_REDIS_URL`. Use disposable test services: tests upgrade and downgrade the database schema. Never point them at your working database.

From `web/`:

```sh
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

GitHub Actions runs backend and frontend checks, including browser tests against a disposable backend.

## Current limitations

Organization headers select a workspace. In authenticated mode, FORGE checks that the signed-in session belongs to that workspace. Keep the local interface private. External effects with an unknown outcome are not automatically replayed. Cancelling a run does not undo completed actions. Uploaded documents currently have no edit/delete UI; revised content needs a new upload and agent version.

### Trusted Google Places lookups

`FORGE_MCP_READONLY_VERSIONS` is an operator-managed JSON list of exact registered
Google Places tool version digests. The default is `[]` (manual review). Only
`google-places/search_restaurants` and `google-places/get_restaurant_hours` can
use this setting. Review the connector implementation and registered revision
before adding its digest; restart the API and worker after changing it.

For pinned revisions, new calls run without a reviewer credential or decision
reason and record a `TOOL_POLICY_ALLOWED` audit event. Endpoint, schema, active
status and agent tool-permission checks still apply. Changing an endpoint or
schema requires a new review and pin. Existing pending approvals are not
silently approved; start a new run to use the updated policy. Other tools retain
manual approval. This is an operator trust policy, not production login or RBAC.

### Workspace authentication

Set `FORGE_WORKSPACE_AUTH_REQUIRED=true` in root `.env` and run `./start`.
Production mode always requires workspace sign-in. The workspace operator
signs in under **Workspace** with the short workspace name, username, and
password. The workspace name is its slug, such as `forge-development`. The
same account is used for approvals.
Each session grants access to one workspace. An existing environment-based
reviewer for that workspace can sign in with their current credentials.

With authentication enabled, provision new workspaces from an operator terminal:

```sh
docker compose exec api python -m forge.reviewers.invite --new "Team Workspace" team-workspace
```

For an existing workspace, pass its ID in place of `--new` and its arguments.
Share the short workspace name and one-use setup link privately. For HTTPS hosting,
configure `FORGE_CONSOLE_ORIGIN` and `FORGE_REVIEWER_ORIGINS` with the
browser-visible origin. Keep the API and data services on a private network.

### Reviewer sign-in (local console)

Run `./reviewer-account` in your own terminal once. Choose a username, the
workspace ID shown in Workspace settings, and a password of at least 12
characters. The command stores only a salted scrypt password hash in the ignored
root `.env`, preserves the reviewer ID for audit history, and reloads the API.
Do not put the password in chat, command arguments, or a committed file.

Open **Workspace → Reviewer access**, or a pending tool approval, and sign in.
An HttpOnly, SameSite=Strict cookie keeps the session across pages and runs for
eight hours. Sign out revokes it. Sessions are stored in Redis using hashed token
keys; Redis restart, expiry, or a password change invalidates access. Login is
rate limited. Approval requests check the session's workspace and same-origin
browser requests. A workspace with password sign-in requires a reviewer session
for approval actions. Sensitive actions still require an explicit
Approve/Deny decision and reason; trusted read-only Places calls need neither.

For a browser-based setup on Docker, an operator can issue a one-use link for
an existing workspace:

```sh
docker compose exec api python -m forge.reviewers.invite <workspace-id>
```

Open the link in the local console and set the reviewer username and password.
The invitation expires after 24 hours. Treat the link as a credential. Once a
workspace has a database-backed reviewer, it takes precedence over the
environment-based account. Use the terminal setup above only for an
environment-based reviewer.

Repeat `./reviewer-account` to reset the password for an environment-based
reviewer. Reviewer access covers approval actions in one workspace. Production
console access requires workspace membership, roles, and HTTPS.

Optional browser approval integration tests use `FORGE_TEST_REVIEWER_PASSWORD`,
`FORGE_TEST_REVIEWER_USERNAME`, and `FORGE_TEST_REVIEWER_ORGANIZATION_ID` for a
**disposable test workspace**, with a fake model backend. They create test agents
and tools in that workspace. Do not run those tests against your real workspace.

## Customer chat pilot

Enable `FORGE_PUBLIC_CHAT_ENABLED=true` and require workspace sign-in. Run
`./start`, then open a saved version of an active agent and use **Customer
chat** to publish it. The version must have no tools, knowledge documents, or
fallback models. Use public information in its instructions, such as a fictional
restaurant menu, hours, and allergen guidance. The version page provides a
standalone demo and an iframe snippet. Use the public HTTPS console address when
copying the iframe for a hosted website.

Visitor chat accepts one message at a time and executes through the regular
queue. The API caps messages at 1,000 characters and permits up to 20
submissions per publication and 60 across the instance per rate-limit window
of one hour. Runs are stored in FORGE. Unpublish the version to disable its
public URL. Visitors should avoid sending private information into the demo.

## GCP staging

The existing GitHub workflows check pushes and pull requests.
**Deploy staging to GCP** is manually dispatched on `dev`. It runs a fresh
Compose smoke test before sending the verified commit to a Compute Engine VM
via IAP. The VM retains named volumes across releases and takes a local
PostgreSQL dump before upgrades.

1. Provision a Compute Engine VM with a persistent disk, Docker with the
   Compose plugin, Python 3, curl, and OS Login. The deploy user needs to run
   Docker. Allow IAP SSH to the VM on port 22 and expose only the HTTPS
   reverse proxy (with HTTP for redirects or certificate setup). Point a
   DNS name at the proxy and forward HTTPS traffic to `127.0.0.1:3000`.
2. Configure GitHub Actions Workload Identity Federation with a condition for
   this repository and `refs/heads/dev`. Grant the deploy service account
   IAP tunnel access and OS Login on the target VM, plus the Compute read
   permissions needed by gcloud. Create the GitHub environment
   `gcp-staging`, restrict it to `dev`, and set its variables
   `GCP_PROJECT_ID`, `GCP_ZONE`, `GCP_VM`,
   `GCP_WORKLOAD_IDENTITY_PROVIDER` (full resource name), and
   `GCP_DEPLOY_SERVICE_ACCOUNT` (email).
3. Under the deploy user's home directory, create
   `~/forge-staging/runtime.env` with mode `0600`. Set
   `FORGE_CONSOLE_ORIGIN=https://your-domain` and
   `FORGE_REVIEWER_ORIGINS='["https://your-domain"]'`. Add provider keys and a
   stable `FORGE_MCP_ENCRYPTION_KEY` there when needed. Enable public chat with
   `FORGE_PUBLIC_CHAT_ENABLED=true` when the pilot is ready to share.
4. Dispatch the workflow after the changes land on `dev`. Connect to the VM
   and use `docker exec forge-staging-api-1 python -m forge.reviewers.invite
   --new "FORGE Staging" forge-staging` to enroll the first workspace operator.
   Verify HTTPS sign-in and the widget on the public hostname.
5. Configure off-VM backups for PostgreSQL and any demo volumes you need to
   keep, preserve the MCP encryption key separately, and test restoring
   them. The pre-deploy dump stays on the VM. If a release breaks, revert
   the change on `dev` and redeploy. Review schema compatibility before
   restoring or reverting a migration.

See [Google's deployment federation guide](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines)
and [IAP SSH guide](https://docs.cloud.google.com/compute/docs/connect/ssh-using-iap).

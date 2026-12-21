# PMS browser pilot

Baseline `f178cef`. Run from the repository root on Linux with Node 24, npm and Rust. Use synthetic data only. Keep the service on loopback and do not forward its port.

## Build and verify

```sh
npm ci
npm run build:pilot
cargo build --locked --manifest-path server/Cargo.toml
node scripts/test-pilot.mjs
```

The test creates disposable accounts and a temporary SQLite database. It exercises registration, availability, booking, stale writes, duplicate slots, department and role restrictions, logout and persistence across a service restart. To also sign in through two isolated browser contexts, set PMS_BROWSER to a Chromium executable and PLAYWRIGHT_CORE to an absolute path to the Playwright Core index.mjs module, then rerun the test. The browser checks invalid login, registration, provider hours, booking, rescheduling, all five calendar views, clinical read-only access, refresh, session reload and logout. The API also races two sessions against one version and expects exactly one successful write.

## PostgreSQL

Install PostgreSQL server and client tools (tested with 18), OpenSSL development headers and pkg-config. Run as an ordinary user. With the same optional browser variables, run the disposable integration suite from the repository root.

```bash
bash scripts/test-pilot-postgres.sh
```

This creates a private Unix socket and temporary cluster with TCP disabled. It starts PMS twice, checks the audit log, backs up with pg_dump, restores into another database and compares every department and audit row. It removes the temporary cluster on exit. Both test commands ignore the normal PMS_PILOT_PG setting.

For a persistent synthetic pilot, provision a dedicated empty database and a role with schema creation privileges for the two tables. Before starting the session below, supply PMS_PILOT_PG through your secret manager or set a local connection string such as the following, adjusted for your socket and role.

```bash
export PMS_PILOT_PG='host=/var/run/postgresql user=pms_pilot dbname=pms_pilot'
```

TCP requires certificate-verified TLS. The local suite uses Unix sockets and does not verify a hosted provider. A configured database failure stops startup. Unset PMS_PILOT_PG to select SQLite. Changing backends selects separate datasets. No records are copied. Pause writes before a cutover and reconcile any changes before switching back.

Startup applies server/migrations/001_pilot.sql idempotently. Each operation opens a connection, locks the department row, checks the snapshot version on writes and commits the JSONB snapshot and audit event together. A department is an access boundary within a single practice. Separate practices must use separate databases until tenant isolation is implemented.

## Start a local session

In Bash, choose two distinct nonempty test passwords without trailing spaces.

```bash
pilot_hash() {
  local secret
  read -rsp "$1 password: " secret || return 1
  echo >&2
  [[ -n "$secret" ]] || return 1
  printf '%s\n' "$secret" | server/target/debug/pms-api hash
}
(
  set -e
  desk=$(pilot_hash desk)
  viewer=$(pilot_hash viewer)
  export PMS_PILOT_ACCOUNTS
  PMS_PILOT_ACCOUNTS=$(printf '{"desk":{"role":"RECEPTIONIST","departments":["ED"],"hash":"%s"},"viewer":{"role":"CLINICIAN","departments":["ED"],"hash":"%s"}}' "$desk" "$viewer")
  server/target/debug/pms-api
)
```

Open the printed address (default http://127.0.0.1:8080) in two separate browser profiles. Sign in as desk, register a fictional patient, set provider hours and book a half-hour slot. Sign in as viewer and refresh Appointments to see the same booking. Clinical access is read-only. Sign out of one profile and verify the other remains active.

The Rust process serves dist-web and the API on the same origin. PORT overrides the port. PMS_PILOT_DB overrides server/pilot.sqlite3. Use a dedicated pilot file and keep desktop databases separate. GET /api/health and /api/ready provide service checks. POST /api/command requires the printed origin. Sessions expire after an hour or on restart. Both stores retain department snapshots and an audit log. Refresh after a version conflict and review the current record before retrying.

## Before staging

- Load-test concurrent use and introduce bounded connection pooling. Registration and scheduling rules live in shared/scheduling.rs for both desktop and browser.
- Replace pilot accounts and local HTTP with managed credential provisioning, login throttling, HTTPS and secure cookies. Review access controls and audit coverage before exposing the service.
- Test tenant isolation, versioned schema upgrades, hosted TLS, backup retention and rollback using synthetic records. Keep desktop storage independent.
- Payments, file storage and the remaining desktop workflows are outside this pilot. No cloud infrastructure is provisioned by these steps.

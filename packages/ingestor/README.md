# Writer ingestor

Two independently runnable entrypoints live in this package:

- `src/index.ts`: existing Bun/Render process, with its original catchup and event handlers unchanged.
- `src/worker/index.ts`: Cloudflare Worker and SQLite-backed Durable Object. Its range processing and event handlers live under `src/worker/`; shared event definitions, address registry and relay helpers remain unchanged.

The existing `bun run start` command still starts the Render ingestor. Worker
tooling adds package dependencies and scripts but does not change that entrypoint.
Keep the Render service suspended, with its configuration intact, during the
Cloudflare trial so it can be restarted for rollback.

`INGESTOR_ENABLED` controls whether Cloudflare indexes events. Keep it `false`
until Render is suspended; the production trial configuration now sets it to
`true`. Production now selects D1 with `DATABASE_BACKEND=d1`; the Postgres path
remains available for rollback. See [database cutover and rollback](../db/README.md).

## Cloudflare execution

One object (`chain:<TARGET_CHAIN_ID>`) coordinates this deployment's chain. It
processes up to 2,000 blocks per alarm. With D1, each event and its replay marker
commit atomically using `DB.batch()`. At most 100 new events are processed per
alarm; busy ranges resume using their markers without advancing the checkpoint
until the range is complete. The checkpoint update and journal cleanup are atomic.
With Postgres, a fresh Hyperdrive connection commits the whole range in one
transaction with per-event savepoints. The
database cursor is authoritative; DO storage contains scheduling and health
metadata, never entry contents. Retrying a committed batch resumes at its cursor.

The API calls the private service-binding `nudge()` after successful onchain POST
routes, including x402. The response does not wait for ingestion and nudge failure
does not fail an already accepted write. Nudges coalesce into a two-minute window
with a two-second polling target. Otherwise, polling targets ten seconds. An
independent minute cron repairs missing alarms. Neither depends on visitors.

Alarms can be late or repeated. Event-handler failures are logged and skipped, matching the old ingestor. Later
events are processed and the checkpoint advances past the failed event. Skipped
data is not automatically retried; recovery requires an explicit replay. The
Worker rolls back writes within a failed event and records its skip, so later
events can commit. D1 transport/availability failures retry rather than being
recorded as bad-event skips.

RPC, connection, savepoint-recovery and checkpoint/commit failures abort the range,
retain its checkpoint, and retry with exponential backoff capped at one minute. A recovery alarm is
persisted before external I/O. The SQL advisory lock prevents overlapping batches
from Cloudflare deployments sharing this database. **The existing Render process
does not take that lock: never run both ingestors against the same database.**

`BLOCK_TAG=latest` is the default, matching the Render ingestor: entries are
indexed as soon as their blocks are observed, without waiting for the safe or
finalized head. The existing API pending-state behavior is unchanged, including
its ten-minute cutoff for confirmed transactions. An outage longer than that can
still temporarily hide unindexed entries; this is an existing limitation.

`safe` and `finalized` are opt-in alternatives that delay indexing and can affect
writing into new Places or editing new entries. They are not drop-in settings for
the current API. No automatic rollback of already committed chain reorganizations
is implemented, matching the existing ingestor's limitation. A mismatch while
fetching an uncommitted range triggers a retry.

Transaction and block metadata are fetched in batches of up to ten concurrent
requests, matching the Render fetch strategy, then events are applied in order.

HTTP requests always return 404 and `workers_dev` is disabled. `nudge()` and
`status()` are accessible only through Cloudflare service bindings. `status()`
reports the last successful run, processed block, observed chain tip,
retry count and next alarm. Event skips emit `ingestion_event_skipped` logs with
block/log/transaction identifiers, without raw SQL errors or entry contents. Compare progress with the configured block tag.
Alert on a stale `lastSuccessAt` or repeated `ingestion_failed` logs.

## Configuration

- `RPC_URL`: Worker secret, an archive-capable HTTP Optimism endpoint.
- `DATABASE_BACKEND`: `d1` in production, `postgres` for the retained adapter.
- `DB`: shared D1 database binding, also bound by the API.
- `HYPERDRIVE`: retained Postgres database, preferably a cache-disabled config.
  Verify the configured ID/account and cache settings before activation.
- `TARGET_CHAIN_ID`: checked against `eth_chainId` before each batch.
- `FACTORY_ADDRESS`, `OLD_FACTORY_ADDRESS`: copy the complete live Render values.
  Legacy addresses accept comma/whitespace-separated strings or a JSON array.
- `START_BLOCK`: used only when there is no database cursor. Replace the default
  genesis value with the deployment's initial block before production activation.
- `INGESTOR_ENABLED`: keep `false` until handoff; only exact `true` runs ingestion.

The bindings in `wrangler.jsonc` identify the existing Writer account resources.
Local development uses the explicit localhost Postgres connection string, never
the remote database. Local secrets belong in ignored `.dev.vars` files.

The Worker uses `node:net.Socket` with `pg` to avoid the pg-cloudflare adapter's
socket-close errors. Both transaction work and connection shutdown are awaited.

## Verification

From this package:

```sh
bun run typecheck
bun run test
bun run build:worker
```

The Workers suite exercises alarms, eviction, recovery and private entrypoints.
The API nudge tests run from the repository root with:

```sh
bun test packages/server/src/ingestor.test.ts
```

For database integration tests, create an empty disposable local Postgres database
named `writer_ingestor_test` and apply `../db/src/migrations/*.sql` in filename
order using `psql -v ON_ERROR_STOP=1`. These tests **truncate fixture tables**;
their config rejects hosts other than `127.0.0.1` and any other database name.

```sh
INGESTOR_TEST_DATABASE_URL=postgresql://writer:test@127.0.0.1:5432/writer_ingestor_test bun run test:integration
```

These tests run inside workerd against actual Postgres with deterministic mocked
RPC responses. They verify discovery of new contracts within a batch, entry ID
zero, unchanged ciphertext, event skipping, continuation after SQL errors, RPC
retry, checkpoint rollback, idempotent replay, chain identity,
and bounded catchup. They do not validate a production RPC provider or Hyperdrive.

## Original Render-to-Workers handoff (Postgres)

1. Take a Postgres backup. Record the Render commit, complete factory list, start
   block, RPC settings and live cursor. Verify the Worker Hyperdrive points to
   that database and supports uncached reads. Confirm employee account coverage.
2. Test against a separate database copy with the live RPC provider, including a
   known historical range, externally submitted writes and downtime catchup.
   Use separate Worker/DO/Hyperdrive bindings so the test cannot advance production.
3. Deploy `writer-ingestor` with `INGESTOR_ENABLED=false` and install `RPC_URL`
   using Wrangler secrets. Deploy this Worker **before** deploying the API's new
   `INGESTOR` service binding. The binding is intentionally absent in API local
   config, so the normal Bun development loop is unaffected.
4. Stop/suspend the Render ingestor and verify it has exited. Preserve its config
   for rollback. Do not delete Render Postgres.
5. Set `INGESTOR_ENABLED=true`, deploy, and let cron start the alarm loop. Check
   cursor progress and one real user create/update/delete before considering the
   cutover complete. The cursor is inherited; do not reset or reindex from genesis.
6. Once stable, retire the Render compute service. The Postgres bill remains until
   the later D1 migration.

For rollback, deploy with `INGESTOR_ENABLED=false`, verify the object is disabled
and any in-flight batch has finished, then restart Render at the database cursor.
Do not start Render while a Cloudflare transaction is still running.

These original handoff steps apply only while Postgres is authoritative. After the
D1 cutover, follow the database rollback instructions above before restarting any
Postgres ingestor; the retained database is no longer receiving application writes.

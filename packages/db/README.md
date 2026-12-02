# Writer database

Production uses Cloudflare D1 (`writer-db`), shared by `writer-api` and
`writer-ingestor` through their `DB` bindings. Both Workers select the adapter with
`DATABASE_BACKEND=d1`. The original Postgres schema, migrations and adapter remain
available for local development and rollback (`DATABASE_BACKEND=postgres`).

- `d1/schema.ts`, `d1/relations.ts`, `d1/index.ts`: SQLite schema and query adapter.
- `d1/migrations`: D1-only migrations. Never apply the Postgres SQL to D1.
- `src/schema.ts`, `src/migrations`, `index.ts`: retained Postgres implementation.

D1 stores dates as epoch milliseconds, booleans as integers, arrays/objects as
JSON, and onchain integers as decimal text to avoid JavaScript precision loss.
The adapter returns the same Date/bigint/boolean/JSON shapes as Postgres. Entry IDs,
storage IDs and ciphertext must survive a migration unchanged. Saved items,
preferences, hidden Places and pending transactions cannot be rebuilt solely from
chain events.

## Migrations and tests

From the repository root:

```sh
(cd packages/db && bunx drizzle-kit generate --config drizzle.d1.config.ts)
bunx wrangler d1 migrations apply writer-db --remote --config packages/server/wrangler.jsonc
bun run --cwd packages/ingestor typecheck
bun run --cwd packages/ingestor test
bun run --cwd packages/server typecheck
```

The Workers tests use local D1, not production. They cover query behavior,
concurrency, stable identifiers, encrypted content, legacy/current events,
atomic event failures and replay across alarms. CI applies D1 migrations before
API deployment. The original `bun db:migrate` command still targets Postgres for
local development; do not use it for D1.

## Direct cutover

The local helper in `migration/` uses remote Hyperdrive and D1 bindings. **Never
deploy it or expose its listener**: `/snapshot` exports the entire application
database. Run it only on loopback, with a private, gitignored backup directory.
Snapshot JSON contains application data, including encrypted private content.

```sh
mkdir -p packages/ingestor/.wrangler/d1-cutover
chmod 700 packages/ingestor/.wrangler/d1-cutover
cd packages/ingestor
bunx wrangler dev --config ../db/migration/wrangler.jsonc --ip 127.0.0.1 --port 8799
```

In a second terminal, capture `/snapshot` to a file with permissions `0600`.
The export uses one repeatable-read Postgres transaction. `GET /compare?offset=0`
compares twenty Places plus saved items, preferences, manager lists and public
discovery; continue offsets in increments of twenty. Comparisons ignore list tie
ordering. Run these before the final pause. Do not edit the helper or its imported
files while it is running; a dev reload can invalidate the Hyperdrive connection.

1. Import a preliminary snapshot and verify data/query parity before downtime.
2. Deploy the API with `WRITES_PAUSED=true` while still using Postgres. This blocks
   mutation routes before auth, relay or x402 payment and pauses its receipt cron.
   GET/HEAD/OPTIONS remain available.
3. Deploy the Cloudflare ingestor with `INGESTOR_ENABLED=false` using
   `bunx wrangler deploy --durable-objects-code-update-mode immediate` from its
   package. Ordinary DO deployments can defer adoption for five minutes. Keep Render's
   ingestor suspended. Wait at least sixty seconds for old API work, and verify
   the ingestor's private `status()` is disabled with no further cursor movement.
4. Capture the final Postgres snapshot. Import it while both databases have no
   application writers. The importer replaces the D1 copy in batches; it is not
   one database-wide transaction, so D1 must stay offline until verification passes.

   ```sh
   node packages/db/migration/d1-copy.mjs import packages/ingestor/.wrangler/d1-cutover/final-snapshot.json --replace-offline
   node packages/db/migration/d1-copy.mjs verify packages/ingestor/.wrangler/d1-cutover/final-snapshot.json
   ```

   Verification compares every application row after representation conversion
   using SHA-256 and checks foreign keys. The destructive replacement flag is
   required when D1 already contains Places. Never run it against the live D1 app.
5. Deploy the ingestor with `DATABASE_BACKEND=d1`, `INGESTOR_ENABLED=true`,
   again using `--durable-objects-code-update-mode immediate`.
   Check its cursor advances from the imported checkpoint without failures.
6. Deploy the API with `DATABASE_BACKEND=d1`, keeping writes paused initially.
   Check public reads. Then deploy with `WRITES_PAUSED=false` and test a real
   create/update/delete and private entry read in the authenticated app.
7. Keep the Postgres snapshot, database, Hyperdrive and suspended Render service
   for rollback until D1 has been exercised in production. Stop the local helper.

## Rollback

Before reopening application writes, rollback is straightforward: disable the D1
ingestor, switch both Workers to `DATABASE_BACKEND=postgres`, re-enable the
Cloudflare ingestor and unpause the API. Postgres resumes at its saved checkpoint;
chain writes made during the pause are caught up normally. Do not also start Render.

After D1 accepts writes, **do not just flip back to stale Postgres**. Pause the API
and ingestor first and export D1 as well as Postgres. Carry new relay rows, saved
items, preferences, hidden state and stable entry/storage IDs back to Postgres,
verify the restored data, then resume. Chain replay alone cannot restore that
application-only state and can allocate different entry IDs. Retain both copies
until rollback verification is complete.

Deleting Render Postgres is a separate retirement step after successful production
use. Keeping it available during the trial continues its Render charge.

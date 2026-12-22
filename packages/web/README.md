# Writer frontend

Production runs on the `writer-web` Cloudflare Worker at <https://www.writer.place>,
with `writer.place` redirecting to `www` as before. The separate `writer-web-preview`
Worker runs at <https://next.writer.place>. Both use vinext with Vite and the
Cloudflare Workers runtime. The original Next.js commands remain available.
The preview uses the production API: signed writes create real onchain entries.

## Local development

Use Node.js 24 and Bun 1.3.14. Install from the repository root with
`bun install --frozen-lockfile`. In this package, configure `.env.local` using
`.env.production.example`, then set the existing app's `PRIVY_SECRET` locally.
Never commit that secret.

```sh
bun run dev                          # Next.js development with hot reload, port 3000
bun run build:vinext                 # Workers production build
bun run start:vinext --port 3002     # Local production preview
node scripts/smoke.mjs http://localhost:3002
bun run typecheck
bun test src/utils
```

`bun run dev`, `bun run build`, and `bun run start` still use Next.js.
Vinext/Workers hot-reload mode stalled on the app shell during local validation,
so development keeps the existing Next.js command. Use the built Workers preview
to validate runtime compatibility.

The two frameworks both generate `.next/types`; `typecheck` regenerates Next.js
types before checking. Avoid running both builds simultaneously. Cloudflare's
generated runtime types are checked separately with `tsconfig.cloudflare.json`
so they do not replace browser DOM types in the frontend.

## Deployment

`cloudflare.config.ts` selects production with mode `live` and the preview in
other modes. It owns the custom domains, observability, and runtime bindings.
The preview emits `X-Robots-Tag: noindex, nofollow` through middleware.

Public `NEXT_PUBLIC_*` values are compiled at build time. `PRIVY_SECRET` stays a
runtime Worker secret. The initial deployment must upload it using a protected
JSON secrets file (for example `{"PRIVY_SECRET":"..."}`) outside version control:

```sh
bunx cf auth login
bun run build:production
bunx cf deploy --prebuilt --mode live --dry-run
bunx cf deploy --prebuilt --mode live --secrets-file /absolute/path/to/secrets.json
node scripts/smoke.mjs https://www.writer.place --production
```

Delete the temporary secrets file after upload. Subsequent deployments preserve
the existing secret. Use `bun run deploy:production` for production and
`bun run deploy:vinext` for the preview. Always build the correct target before
using `cf deploy --prebuilt`; the most recent build replaces the local output. GitHub Actions uses the
existing `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` repository secrets;
`.github/workflows/deploy-web.yml` builds, tests, deploys, and checks production
on relevant main-branch changes. Manual dispatch can select production or preview.
This automation becomes active when the migration branch is merged.

No persistent response/data cache or Cloudflare Images binding is configured.
Cookie-dependent HTML must remain uncached. Image components serve original
assets until an optimizer is configured.

## Compatibility adjustments

- React, React DOM, and React Server DOM are pinned together at 19.3.1.
- `.well-known` URLs rewrite to route handlers outside the hidden directory,
  because vinext does not discover that directory. They reuse the original
  manifest handlers and keep the public URLs and payloads unchanged.
- Social images load their font inside the request. Vite aliases `ogAssets` to a
  bundled font and background image implementation for Workers; Next.js retains
  its asset loader.
- The editor uses global animation definitions instead of invalid nested copies.

## Acceptance and rollback

Allow `https://next.writer.place` in Privy and WalletConnect origin settings if
the existing configuration does not already allow it. Check login and session
restoration, public and private entry reads, create/edit/delete, both embedded
and external wallet signing, and mobile editor/navigation behavior with an
authenticated account. The automated smoke test only exercises read requests
and synthetic cookie hints; it does not establish authenticated write success.

Keep the Vercel deployment available during the initial rollout. Before the
cutover, DNS resolved `writer.place` to `216.198.79.1` (A record), and
`www.writer.place` to `248869d424e00359.vercel-dns-017.com` (CNAME). To roll back,
remove the production Worker custom domains and restore the Vercel DNS records
with proxying disabled (both original records were DNS-only); confirm the
existing apex-to-www redirect. The exact original records are saved locally in
`.cloudflare/dns-cutover-backup.json`.
Do not redeploy the Cloudflare production configuration while rolling back,
because it reattaches those domains. Both frontends use the same API, so this
does not require a database rollback.

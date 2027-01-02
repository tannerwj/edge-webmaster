# Contributing

Edge Webmaster is a single-tenant, self-hosted worker. Contributions are
welcome — especially new connector packs.

## Ground rules

- `master` is the only long-lived branch. Commit messages describe the change.
- Run `npm run verify` for a small change. This builds once and runs Abacus, unit tests and Worker checks concurrently. New routes and tools ship
  with tests in the same commit: unit tests for pure logic, mocked-upstream
  tests for pack handlers, and probe coverage for HTTP/MCP behavior.
- Credentials are never logged, returned, or committed. Upstream secrets are
  stored only AES-GCM-wrapped in D1.

## Adding a connector pack

1. Create `src/packs/<id>.ts` implementing `ConnectorPack`: id, namespace,
   auth type, setup fields, `credentialsPresent`, `health`, and `tools` whose names
   are `<namespace>_<method>`.
2. Register it in `src/packs/index.ts`. MCP discovery, code-mode proxies and the connection overview use the registered pack.
3. Wire credential storage and the provider setup form. For optional property grants, explicitly define the provider's identifier and how each operation is scoped before enabling property selection.
4. Add mocked-upstream tests and a probe assertion that the pack stays hidden
   until configured.

## Backend effects

Worker routes, connector handlers and database operations return lazy Effect
programs. Use `operation(function* (...) { ... })` for a named operation and
`yield*` to compose it. Only Worker, OAuth and sandbox entry points call
`runRequest`. Use `yield* background(ctx, work)` for best-effort tasks that
can finish after the response.

- Put D1 calls inside `database(() => ...)`, including statement preparation
  when possible. Use `cryptoIO` and `platform` for native bindings.
- Return `yield* fail(message)` for an expected, user-safe error. Shared
  synchronous validators can throw `OpError`. Handle failures with
  `Effect.result` or `Effect.catch`. JavaScript `try/catch` around a
  `yield*` cannot recover an Effect failure.
- Use `request` from `src/effects/http.ts` and consume the response inside
  its callback. Validate data before caching it or replacing a snapshot.
  Keep provider diagnostics, SQL and credentials out of errors.
- Wrap a composite Google report in `withGoogleReads` to share one token
  lookup and three concurrent reads. Only read-only Search Analytics and
  GA4 report queries retry, once on HTTP 502, 503 or 504 without
  `Retry-After`. Keep mutations, quota reservations and paid requests
  outside retries. Use `withReceipt` for a reserved send that needs a
  durable outcome even if the caller disconnects.

The checks include TypeScript for the Worker, dashboard and tests. Use a fake
`HttpClient` and Effect's `TestClock` to exercise timeouts and retries.
`tests/effects.test.ts` has examples.

## Verification

| Change | Command |
| --- | --- |
| Small change | `npm run verify` |
| Sign-in, grants, permission or revocation | `npm run verify -- access` |
| Search, Bing, Analytics or IndexNow setup | `npm run verify -- onboarding` |
| Shared runtime, migrations, cross-cutting or CI | `npm run verify -- full` |

Use a browser for UI changes. The full run exercises both MCP modes. Each command builds its own dashboard. Keep generated scripts and the shell out of commits. See [the release instructions](DEPLOY.md#updates-and-rollback) for the named deployment environments.

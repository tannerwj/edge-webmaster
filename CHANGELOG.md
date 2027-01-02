# Changelog

## 0.25.0 — 2027-01-01

- Put common site methods first in discovery. Explain unavailable setup and submission methods and scoped alternatives in the first text result. Keep blocked methods out of the callable catalog.
- Check Cloudflare zone and record visibility on request without publishing. Separate outstanding setup from existing permissions and return retry labels on the original connection. Apply `0027_setup_retries.sql` before upgrading.
- When GA4 Realtime is quiet, check the latest reported event minute for the exact hostname and stream over 90 days. Keep missing data and failed checks distinct.
- Update onboarding, site check-in and visibility playbooks for agents that use their existing site data and task trackers.

## 0.24.0 — 2027-01-01

- Match same-name OAuth connections by code, approval time, session start, latest tool result and assigned websites. Search, sort, rename and confirm the exact connection before revocation. Agents can report their own code using `search_tools`.
- Apply `0026_agent_activity.sql` to index prior usage and track new sessions. Existing grants keep their permissions.
- Build the dashboard locally and in CI. Select focused checks and deploy the same verified bundle to staging and production with `npm run ship`.

## 0.23.1 — 2027-01-01

- Recognize empty GA4 totals when Google returns only the report type, currency and time zone. The saved report records the date range and leaves metrics unknown. A missing row paired with a positive row count still fails validation.

## 0.23.0 — 2027-01-01

- Add websites during consent or assign several to one connection. Use **Agent access → Manage websites** to name an OAuth connection, edit per-site permissions and withdraw access without replacing the token.
- Check GA4 Realtime for the matching web stream and see when a date enters acquisition reports. Empty reports include a reporting window and a next step. Malformed reports leave saved data intact.
- Add daily search, Analytics and Bing monitors plus weekly IndexNow and mobile speed monitors in one step. Existing intervals and rules stay in place. Collection runs on request.
- See redacted TXT diagnostics for pending Google verification, discover scoped alternatives for direct provider checks, and use `execute` with `read_only: true` for batches that can safely retry an interruption.
- Submit structured feedback with up to 16,000 characters in the body.
- Apply migration `0025_agent_websites.sql` before deploying. See [rollback guidance](DEPLOY.md#updates-and-rollback) before reverting a release with edited connections.

## 0.22.0 — 2027-01-01

- New one-website connections default to **Manage this site**. Set up missing services and send sitemaps and changed URLs without a second approval. Choose submission review, read-only or custom access instead when needed. Existing grants keep their permissions.
- Select a GA4 parent account by name and ID. Reconnecting preserves linked properties and skips their setup. A single available account is selected automatically.
- Check `sites.readiness.can_submit` and use `sites.submit_action` to send. Proposals still wait for review. Both paths keep receipts, quota checks and duplicate protection.
- See missing setup permissions in discovery and readiness, full review URLs, Bing homepage verification diagnostics, IndexNow key reuse guidance and safer instructions for interrupted batches.
- Get a shorter selection of media questions based on real titles and release topics.

## 0.21.0 — 2027-01-01

- Give a one-website writer permission to set up selected Search Console, Bing, GA4 and IndexNow properties. Existing grants keep their current scope. New links become available to the connection that verified or created them.
- Choose separate DNS access or allow Edge Webmaster to publish only Google’s verification TXT in the matching Cloudflare zone. Follow the updated onboarding playbook and check readiness for owner steps, pending proofs and collection status.
- Review sitemap and URL submissions in Submissions. Accepted Bing URL batches report their size and the previous quota. Direct writers can remove a Search Console sitemap.
- Draft media, catalog and informational questions from profile topics or provide specific media titles and a release year. Commerce remains the default.

## 0.20.1 — 2026-12-29

- Keep the last good search and analytics reports when Google sends an invalid response. Related queries share one token refresh and run up to three at a time. Read-only report queries retry once on HTTP 502, 503 or 504 when Google omits `Retry-After`.
- Preserve a new Google sign-in when an older connection test finishes late. A temporary provider error no longer disconnects the account.
- Return HTTP 413 consistently for oversized dashboard requests.
- Keep saved inventory comparisons in view when results load slowly. On small screens, show the buyer question before its details and keep the Answer Map controls together.

## 0.20.0 — 2026-12-13

- Find study groups where an engine cites your site and recommends someone else. Inspect first choices and the original answer from the new Recommendation gaps view or `sites.study_gaps`.
- Check matched changes against single-day omissions. Exclude incomplete or stale groups and show whether dropping one observed day changes the direction.

## 0.19.0 — 2026-12-13

- Import up to 20 reviewed website briefs with properties, public URLs and buyer questions in one atomic batch. Existing websites are skipped. No provider or paid calls.
- Give site agents a draft template and let unrestricted connections preview setup with `sites.plan_setup`. The owner or an unrestricted direct writer can confirm an unchanged plan with `sites.apply_setup`.

## 0.18.0 — 2026-12-13

- Open a priority inbox across up to 50 authorized sites at once. Separate owner decisions from agent investigations and resume active claims for the current connection.
- Provide a scoped next read for each item and a direct finding lookup, including active task and source evidence. Detect changes during pagination.

## 0.17.0 — 2026-12-13

- Count server access logs locally in the browser or from standard input. Keep visitor details and unknown paths out of the transmitted aggregates.
- Compare finished UTC days, inspect reported AI client errors, save versioned corrections and join tracked page counts to reports, alerts and page evidence.

## 0.16.0 — 2026-12-13

- Preview and atomically apply partial build observations to the page inventory. Preserve goals, omitted fields and evidence. Review removed links, recheck affected answer assignments and reopen saved receipts.
- Add an offline HTML build reader for agent-ready inventory and release previews, with explicit URL mapping and optional link collection.

## 0.15.1 — 2026-12-13

- Deploy the signed dashboard scripts through Workers Static Assets, with the existing access policy, hash-based script checks and private immutable caching. Keep them out of the Worker code bundle.

## 0.15.0 — 2026-12-13

- Check sitemap XML, text lists and indexes against the inventory and prior revisions. Preview omissions, date issues and conflicts, add reviewed pages and draft XML locally.
- Read Google and Bing sitemap status on a single host, prepare owner-reviewed submissions, save reports and monitor coverage. Add a sitemap review playbook.

## 0.14.0 — 2026-12-13

- Plan source research across up to 2,000 observations, with balanced intent weights, overlapping citations, known costs, hostname limits and evidence links.
- Surface brand list changes in pending reviews. Exclude outdated matches from live visibility comparisons and allow reviewers to update them with the original evidence.

## 0.13.0 — 2026-12-13

- Trace recorded homepage and directory routes, identify groups without a route and find pages that every path to another destination must pass through.
- Compare proposed link additions, removals and page retirements without making changes. Use a shared map version to detect stale plans. Save reports and monitor high-intent pages without a recorded route.

## 0.12.0 — 2026-12-13

- Compare adjacent windows of Cloudflare HTTP traffic for one hostname or a public inventory path. Inspect hourly gaps, status codes, cache outcomes and sampling information.
- Review saved errors in the page explorer, track thresholds and use the traffic investigation playbook with a website agent.

## 0.11.0 — 2026-12-13

- Map buyer questions to pages and selected firsthand evidence. Inspect query fan-out, recommendation gaps, citation examples and matching search reports in the dashboard and MCP.
- Draft a focused investigation without copying private provider metrics. Surface changed or aging evidence in site check-ins, page reports and visibility alerts.
- Use compact mobile section navigation with jump menus. Apply migrations through `0020_answer_targets.sql` before deployment.

## 0.10.1 — 2026-12-13

- Load a small setup form before starting the dashboard. Reuse content-addressed scripts on subsequent visits and defer administration, site tools and AI visibility until needed.
- Check script contents on download and restrict execution to the build’s exact hashes. Offer a reload if a previous release is no longer available.

## 0.10.0 — 2026-12-13

- Import Bing AI Performance exports in the dashboard or through MCP. Preview mapped fields and protect corrections with property and revision checks.
- Compare matched periods, see which pages support grounding queries and bring citation changes into page reports, alerts and a dedicated agent playbook.
- Apply migrations through `0019_bing_ai.sql` before deployment.

## 0.9.0 — 2026-12-13

- Check build and live manifests against page expectations. Inspect lost routes, crawl controls, canonical and redirect chains, sitemap conflicts and reported metadata errors.
- Compare exact pages across releases. Keep omitted checks unverified, link live evidence to recorded changes, and ask for retests when observations become stale. Page priority uses the reader’s permitted metrics.
- Apply migrations through `0018_release_checks.sql` before deployment.

## 0.8.0 — 2026-12-13

- Coordinate work in a shared task queue. Promote findings, reserve a page across sessions, submit evidence and record an owner decision with revision history.
- Surface work in the portfolio, page explorer and session check-in. Limit linked tasks to the original provider grant. Add the task handoff playbook.
- Apply migrations through `0017_site_tasks.sql` before deployment.

## 0.7.0 — 2026-12-13

- Compare phone and desktop Core Web Vitals, inspect page histories and monitor performance regressions separately from lab measurements.
- Connect Microsoft Clarity per website and investigate friction on public inventory pages. Limit export usage across agents and link findings to the page explorer.
- Apply migrations through `0016_clarity.sql` before activating this version.

## 0.6.1 — 2026-12-13

- Resume a website session with one read of goals, recent changes, allowed properties, findings and owner decisions. Copy task briefs for nine agent workflows from the dashboard.
- Reduce startup context by loading full tool schemas on demand. Browse by namespace and scope, search exact proxy names and page through structured tool results. Show an explicit warning if sandbox output is omitted.

## 0.6.0 — 2026-12-13

- Pin OAuth connections and tokens to a saved hostname. Grant workspace writes without direct provider writes or paid calls. Choose individual linked reports on tokens.
- Queue and review Google and Bing sitemaps, Bing URL submissions and IndexNow notifications. Check the payload, host, active credentials and Bing quota before sending. Record provider receipts and manually reconcile uncertain delivery.
- Connect change history to submissions and show requests awaiting a decision in the portfolio. Existing connections retain their original scopes.

## 0.5.0 — 2026-12-13

- Save repeatable question sets and inspect coverage by engine, model, method and day. Compare only complete groups using equal weights. Review results against the same brand list.
- Include new competitors found in the actual answer. Track recurring attributes, direct evidence, recommendation rank and sentiment.
- Check profile facts against public sources and record new revisions. Surface aging evidence and contradictions in saved reports and the portfolio.
- Apply migrations through `0013_source_checks.sql`. Older observations need review for inclusion in studies because they lack a recorded brand definition.

## 0.4.0 — 2026-12-13

- Find existing sites across connected services and review exact host matches before adding profiles. The setup checklist reports missing context, authorized provider coverage and next tasks.
- Inspect the default URLs on GA4 web streams. Scoped discovery limits property suggestions to granted sites and providers.
- Plan experiments against logged launches and compare Google Search, Google AI, GA4 or reviewed AI visibility metrics. Inspect eligible samples, missing days, comparison pages and overlapping site changes before recording a decision.
- Apply migrations through `0011_experiments.sql` before deployment.

## 0.3.0 — 2026-12-13

- Sites now share profiles, property mappings, a change log and a prioritized portfolio across authorized clients.
- Collect daily site reports, flag thresholds and coordinate due refreshes. Google reports include the generative AI scope and a query and page opportunity review.
- Join page inventories with inspections, search, analytics, AI crawler paths and citations. Follow internal links and check for duplicated content or outdated crawl evidence.
- Track AI answers through manual imports or individually approved API runs. Compare brands, quoted attributes, factual discrepancies, recommendations and source priority.
- Expanded Google, Bing, Cloudflare crawler and IndexNow operations, OAuth consent, reusable workflows and private feedback.
- Apply migrations through `0010_pages.sql` before activating this version. Existing mappings and token scopes continue to work. Review unrestricted writers before enabling paid runs.

## 0.2.0 — 2026-11-25

The setup wizard is now a real dashboard, and the Google sign-in flow is
fixed end to end.

- React dashboard replaces the wizard UI: Dashboard, Connections with a page
  per connector, Agent Tokens, and Activity, with path-based routing (no
  more hash routes) and a profile menu with persisted theme preferences and
  logout.
- Permanent staging deployment (`deploy:staging`) — a twin instance with its
  own D1 and no Access in front — so every change is verified live before
  production.
- Per-connector pages with turnkey, numbered setup steps and deep links
  co-located with the fields they configure; the Google setup leads with an
  auth-method chooser (OAuth sign-in recommended for your own sites, service
  account for headless/team setups).
- Honest five-state connection statuses (not connected / available /
  configured / connected / error): "Connected" only appears after a real
  health check passes — PageSpeed/CrUX on a fresh install now correctly reads
  "Available — no setup needed."
- Service-account JSON can be picked as a file or drag-and-dropped, not just
  pasted, with instant client-side validation.
- Test connection results render inline next to the button you clicked, with
  a last-tested timestamp and the list of properties the connection can see.
- OAuth fixes: the access-token cache is keyed to the credential that minted
  it and invalidated on any credential change (a stale token from a replaced
  client caused "invalid authentication credentials" errors); credential
  saves no longer blank the sibling field; saved credentials show as masked
  panels so nothing looks lost; testing before sign-in returns plain guidance
  instead of a raw Google error; consent-screen steps and links corrected
  (consent step links the audience page, with the Publish-vs-test-users
  choice and the 7-day Testing expiry spelled out).
- Agent Tokens page gains "Set up your agent": per-client copy snippets and
  a downloadable agent-ready Markdown setup file (also at
  `GET /setup-agent.md`).

## 0.1.0 — 2026-11-24

First release.

- Code-mode MCP server (search_tools + execute) with a Dynamic Worker sandbox
  and typed per-connector proxies; raw catalog mode via MCP_MODE=raw.
- Connector registry: packs advertise tools only when configured and healthy.
- Google Search Console (8 tools including batch inspection and the
  performance-review composite), GA4 (5 tools), Bing Webmaster (5 tools),
  PageSpeed Insights + CrUX (3 tools).
- Setup wizard: Google OAuth (BYO client) and service-account connection,
  Bing and PageSpeed keys, per-agent scoped tokens, connect snippets,
  metrics, audit log, feedback with receipts.
- AES-GCM-wrapped credential storage in D1; hashed agent tokens.

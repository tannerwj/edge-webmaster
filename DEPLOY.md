# Deploy Edge Webmaster

## Install in your own Cloudflare account

1. Use a Workers Paid account for the Dynamic Worker loader used by code mode. Cloudflare meters dynamic workers, requests and CPU time. [Pricing](https://developers.cloudflare.com/dynamic-workers/pricing/)
2. Click **Deploy to Cloudflare** in the README. Choose your own repository, Worker name and D1 database. Keep the build and deploy commands set to `npm run build` and `npm run deploy`. The button provisions D1 and the deploy command applies the schema through the `DB` binding. [Deploy button documentation](https://developers.cloudflare.com/workers/platform/deploy-buttons/)
3. Generate two independent random 32-byte secrets in your password manager. Supply `DEPLOYMENT_SECRET` to encrypt provider credentials and `SETUP_TOKEN` to unlock the dashboard. Keep the encryption secret stable across releases. If your deployment did not prompt for them, set both under Worker settings → Variables and Secrets as secrets.
4. Open the new Worker URL, enter your setup token and choose a connector. PageSpeed can run a lab report on a public page immediately. Search Console and GA4 share a Google sign-in. Bing uses its own key. Test a connection to see which properties it can reach.

For manual installation, run `npm ci`, create a D1 database with `npx wrangler d1 create edge-webmaster`, and copy its ID into the top-level `DB` binding in your clone. Run `npm run build`, `npx wrangler deploy --dry-run`, then `npm run deploy`. Supply the two secrets with `npx wrangler secret put NAME`. The dashboard requires authentication even during first setup.

## Enable agent sign-in

Use browser OAuth when a person can approve the connection and the client can keep and refresh its grant. This works for a desktop assistant or a hosted bot acting on your behalf. Use a dedicated scoped bearer token for unattended jobs that must run independently of your sign-in or for clients that only accept an Authorization header. Give each automation its own credential and restrict it to the connectors, properties, and actions it needs.

New installs use the `OAUTH_KV` binding to store OAuth clients and grants. For an existing Worker, create a dedicated KV namespace and attach it under Worker settings → Bindings as `OAUTH_KV`. Add the same binding with its namespace ID to the Wrangler environment you deploy, and set `PUBLIC_URL` to the canonical dashboard origin. Keep the namespace stable across releases. Apply D1 migrations before deploying the update.

If Cloudflare Access covers your dashboard hostname, configure these protocol paths to reach the Worker directly. Edge Webmaster authenticates each MCP request. Disable Cloudflare-managed OAuth on the old `/mcp` application when moving to this setup.

- `/mcp` for new clients. Existing Edge Webmaster OAuth clients on `/mcp/connect` and token clients on `/mcp/token` can keep using those paths.
- `/agent-oauth/token` and `/agent-oauth/register`
- `/.well-known/oauth-authorization-server`
- `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/mcp`, and `/.well-known/oauth-protected-resource/mcp/connect`

Keep `/agent-oauth/authorize` and `/api/agent-connections` behind your dashboard administrator policy. Set `ACCESS_TEAM_DOMAIN` and `ACCESS_ADMIN_AUD` to that policy's team origin and application audience. If you previously used Cloudflare-managed OAuth, reconnect those clients to `/mcp` to get a grant issued by Edge Webmaster. Existing grants issued by Edge Webmaster continue to work at the URL where they were approved.

Test a signed-out `/mcp` request for a Worker OAuth challenge, then approve a read-only grant and run a report. For rollback, restore the previous Worker and Access policy configuration. Keep the KV namespace to preserve Edge Webmaster grants.

## Give an agent access

For browser OAuth, copy the URL from **Agent access** into your agent and choose **Read only** or **Read and write** on the consent screen. Give the agent an optional label during sign-in. **Your connected agents** shows the original approval, latest session start and most recent recorded tool call, including failures. Session dates and discovery calls start with 0.24.0. Older calls are matched using the connection identity when available. Missing history alone cannot establish inactivity.

When several grants share a name, ask each agent to call `search_tools` and return only its `connection_code`. Search for that code, name or domain. Use **Manage websites** for website labels or **Rename** for workspace labels. **Revoke** shows the exact connection for confirmation and withdraws its pending submissions. Each grant is independent.

For an unattended client, open **Automation tokens**, choose the lifetime and permissions, and limit the connectors or sites the client needs. Tokens default to 90 days, with lifetimes from 1 to 365 days. Existing tokens keep their original expiration. Copy the new token once and use it with the same `/mcp` URL. Clients that ask for HTTP headers use `Authorization` and the value from **Copy header value**. Use exact property IDs, such as a full Search Console property, a verified Bing URL, or a numeric GA4 property ID.

## Onboard a website from an agent

When connecting from an MCP client, select a saved hostname, **New website** or **Multiple websites**. For a group, check saved hosts and enter new domains one per line. Approval creates a separate saved site with an empty profile for each new HTTPS root. A single permission choice and Analytics parent apply across this selection. If accounts differ, add those sites separately in **Agent access → Manage websites**. For a token choose **Selected websites** and use **Add another website**.

Keep **Manage this site**, choose the Analytics account if prompted and select **Allow access**. Setup applies to missing links only. Use **Sites → Find sites** and confirm known mappings before setup. When a link changes the owner must approve the replacement through **Manage websites**. No website grant automatically gains future sites. Workspace-wide access also covers future sites, so reserve it for a coordinator that needs that reach.

The approving administrator can add, edit and remove individual domains on an active website connection or token. A label in **Manage websites** distinguishes multiple connections from the same client. Changes apply on the next tool call, including later calls in the same batch. Existing submissions in flight can finish. Changing or removing a site's grant withdraws its pending submissions and clears pending proofs for that connection. Complete or reconcile in-progress Analytics creation before changing the parent account. To remove the last site, revoke the connection. To upgrade read-only consent to a writer or switch from workspace access, reconnect or issue a new token.

**Manage with submission review** keeps setup and queues every send. **Custom access** lets you limit setup, allow just sitemaps or keep the review queue. **Read only** excludes both setup and sending. None of these website options grants paid runs or general provider access.

1. Connect Google and Bing under **Connections**. Enable Search Console, Site Verification, Analytics Admin and Analytics Data APIs in the Google Cloud project. The Google OAuth scopes are `webmasters`, `siteverification.verify_only`, `analytics.edit` and `analytics.readonly`, with the prefix `https://www.googleapis.com/auth/`. These are the existing scopes. If a previous authorization lacks one, use **Sign in with Google** again and approve it. Test the connection. A Google reconnect during verification requires a fresh setup grant.
2. Managed setup uses a Search Console domain property covering all protocols and subdomains. It permits adding only Google's verification TXT to the matching Cloudflare zone through the saved token. Restrict Zone Read and DNS Write to that zone. Existing DNS records are preserved. If the exact zone is unavailable, use separately authorized DNS access. **Custom access** offers a domain without Cloudflare publishing or an HTTPS prefix with file verification.
3. Have the website agent publish the Bing meta tag and IndexNow file with its authorized deployment tools. Keep credentials and verification values out of logs, profiles and proposals.
4. The GA4 dropdown shows parent accounts available to the connected Google identity. One account is preselected. For several, choose one or **Skip GA4**. If lookup fails, check **Connections → Google Analytics 4 → Test connection** and enter the numeric parent ID if known. The identity needs permission to create properties in that account. Confirm the display name, IANA time zone and three-letter currency.
5. Have the agent call the top-level `get_playbook({name: "site_onboarding", site_url})`, then `sites.readiness({site_url})` in `execute`. Check remaining setup permissions in `can_setup`, all setup permissions in `setup_grants`, and check `can_submit`, `owner_setup` and each integration's `setup` instructions. A false `can_link` disallows manual changes. Finish all links and profile edits before proposing submissions because any change to the site revision invalidates pending proposals.

| Step | Calls and verification |
| --- | --- |
| Search Console | With Cloudflare TXT permission, call `sites.readiness({site_url, check_dns: true})` for the exact zone and record read check. Reads cannot establish DNS Write. Use `gsc.publish_verification_txt` when authorized and offered in `setup.dns.optional_method`, or `gsc.get_verification_proof` for the record or file. Publish it, then call `gsc.verify_site`, which also adds the property. `gsc.add_site` alone never links a property. Wait for DNS or file visibility before retrying a pending result. |
| Bing | Call `bing.add_site`, publish the returned meta tag in the homepage head and call `bing.verify_site`. For `pending_proof`, inspect the independent homepage check and refresh stale caches. |
| Analytics | Use `ga4.create_property` and `ga4.create_web_stream` with a distinct stable `external_id` per step. Use the property's ID from this connection and the exact HTTPS root as `site_url`. Only install tracking when separately authorized with the site's intended consent settings. Check a consented visit with `sites.realtime({site_url})`. This reads one exact matching stream and can include activity from other hosts using that same stream. Pause after an uncertain create and check Analytics Admin before taking further action. |
| IndexNow | Check the deployment for an existing key first. Reuse it through `indexnow.prepare_site` with `api_key` when possible. Publish the exact file at the HTTPS root with no redirect. Call `indexnow.verify_site` with the same key. Identical retries of preparation return the same file until verified. |
| Submissions | Check prior receipts, then use `sites.submit_action` for operations in `can_submit`. Send `gsc_submit_sitemap` and `bing_submit_sitemap` separately with the published sitemap in `urls`, a reason and stable `external_id` per provider. For review use `sites.propose_action` and return `review_url`. Pending requests have not been sent. Check `sites.get_action` before any retry. Bing URL sends check remaining quota. |
| Baseline | Confirm `collect` in readiness. Use `sites.refresh` with sources `search`, `bing`, `analytics` and `indexnow` where available. Check individual results and look for `observed` after successful collection. A report can be empty on a new property. |

For Cloudflare crawler reports and Clarity, follow the owner instructions in readiness. Store the credentials only in **Connections**. To repeat a setup step, keep the same connection, inputs and non-secret external ID. The first preparation reserves the ID. If publishing fails, check DNS before retrying and use the same `setup.external_id` to retrieve the proof. Never put a key or verification value in this label.

For a quiet GA4 stream, check `history` for the last reported activity on this exact host. Test a consented visit. For strict content security policies, compare blocked script, connection and image requests with [Google's tag guidance](https://developers.google.com/tag-platform/security/guides/csp). With client-side navigation such as Astro view transitions, [check for one page view per route change](https://developers.google.com/analytics/devguides/collection/ga4/single-page-applications) before adding manual tracking.

For a new site, check `sites.list_sites` and use the saved revision to update its profile. On a multi-site connection, always supply the exact HTTPS root as `site_url` to `ga4.create_property`. For `pending_dns`, check `diagnostic.status`, `txt_count`, `google_txt_count` and `proof_found`. The public check queries Google Public DNS using only the record name. It never returns the TXT values. A null result is inconclusive.

Once linked, call `sites.setup_monitors({site_url})` to add missing daily search, Analytics and Bing plans and weekly IndexNow and mobile speed plans. Existing monitors and thresholds remain unchanged. Call `sites.refresh_due({site_url})` at daily check-ins. No background scheduler is installed. After a significant deployment, refresh speed and IndexNow and inspect up to five changed pages with `sites.inspect_pages` where authorized.

For read-only batches pass `read_only: true` alongside `code` to `execute`. A write fails before it reaches its handler. On a sandbox interruption use the returned `code`, `retryable`, `retry_policy` and `reference`. Retry at most once if instructed. If a write may have run, check receipts before taking further action.

## Connect IndexNow

Open **Connections → IndexNow**. Enter the exact HTTPS site root, download the generated verification file (or enter an existing IndexNow key), and publish the file at that website’s root. If your hosting plan does not let you serve a root text file, use your host’s native IndexNow integration if available. Click **Verify file and save site**. Repeat for each hostname you manage.

Select a verified site and enter its changed URLs to submit from the dashboard. For an agent, give a write token access to IndexNow and optionally list exact HTTPS site roots including the trailing slash. Ask it to call `indexnow.submit_urls({site_url:"https://example.com/", urls:["https://example.com/updated"]})`. Managed OAuth and read tokens can recheck the key file. HTTP 200 confirms submission and 202 means IndexNow is still checking the key. Indexing is a separate search-engine decision. Disconnecting clears all saved IndexNow sites from this installation. [IndexNow protocol](https://www.indexnow.org/documentation)

## Connect PageSpeed Insights and CrUX

PageSpeed lab reports can run without a key. For CrUX field data and history, enable **PageSpeed Insights API** and **Chrome UX Report API** in the same Google Cloud project. Open each API’s Library page and click Enable (Manage means it is already enabled). If an API is missing from the restriction picker, confirm it is enabled in the project that owns the key, then reload Credentials. In Credentials, create a dedicated API key. Set **Application restrictions → None** for the standard server-side Worker. Set **API restrictions → Restrict key** and select only those two APIs. Save the key in Connections → PageSpeed Insights + CrUX. **Test connection** checks CrUX. Run a PageSpeed lab report to check the other API. OAuth publishing status has no bearing on this key.

## Connect Google

Use the setup wizard's Google card. You need your **own** Google Cloud
project — there is no shared OAuth client, by design. Pick one of two
methods in the wizard:

**OAuth sign-in (External) — recommended for your own sites.** The
connection acts as your Google account, so every Search Console and GA4
property you can already open works immediately, with no per-property
grants. Follow the wizard's seven steps:

1. Create a Google Cloud project.
2. Enable the APIs: Google Search Console API, Google Analytics Data API,
   Google Analytics Admin API, and Site Verification API.
3. Set up the OAuth consent screen at
   <https://console.cloud.google.com/auth/audience>. If this is the
   project's first time, start at
   <https://console.cloud.google.com/auth/overview> → Get started; enter an
   app name, your user support email, and a developer contact email. At
   Audience choose **External** — Internal only appears for Google Workspace
   organizations, and only accounts inside that organization can use it, so
   personal Google accounts use External.
   - **Test immediately.** Leave Audience in Testing and add your account to Test users.
     For the Search Console and Analytics scopes, Testing refresh tokens normally expire after seven days.
   - **Prepare to publish.** In [Branding](https://console.cloud.google.com/auth/branding),
     enter your authorized domain. Use your deployment’s HTTPS origin plus `/about` for
     Application home page, `/about/privacy` for Privacy policy and optionally
     `/about/terms` for Terms of service. A logo is optional. Each self-host uses its own
     OAuth project, domain and support address. Review the published wording against your
     actual data practices, including any agent providers you authorize.
   - If Cloudflare Access covers the hostname, add a more specific self-hosted Access
     application for the three information paths, with a public Bypass policy. Open all
     three signed out and confirm the dashboard still requires sign-in. To roll back
     public access, remove that path-specific application.
   - Save Branding, then return to Audience → Publish app. For verification, verify
     ownership of the domain in Search Console using a project owner or editor account.
     Check Verification Center for any required brand or scope review.
     [Google’s branding requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification)
4. Create the OAuth client at <https://console.cloud.google.com/auth/clients>:
   Create client → Web application; under Authorized redirect URIs click
   Add URI and paste the redirect URI the wizard displays
   (`https://<your-instance>/auth/google/callback`); then Create and copy
   the Client ID and secret Google shows.
5. Paste the Client ID and secret into the wizard and Save. The wizard then
   shows the saved client (with a masked ID) at the top of the OAuth flow.
6. Click **Sign in with Google** and approve access.
7. Test the connection in the wizard — success lists the properties the
   connection can see.

**Service account — headless / team setups.** No sign-in and no token
expiry, but you grant access by hand per property. Create a service account
in your Google Cloud project, download its JSON key, paste it into the
wizard, and add the service account email as a user on each Search Console
property and GA4 property it should read.

## Cloudflare AI Crawl Control

In **Connections → Cloudflare AI Crawl Control**, create and save a Cloudflare API token. Select **Zone Read**, **Analytics Read**, and **Bot Management Read**. Under **Zone Resources**, choose only the zones you want to expose. For zone-wide policy changes, use **Bot Management Write**. For per-crawler blocks, add **Zone WAF Read** to see the rules or **Zone WAF Write** to manage them. **Test connection** checks zone discovery and Bot Management access on the first zone. Run a report in **Site reports** to check analytics access for each zone. [Create a Cloudflare API token](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/)

- **Discovery and analytics.** Find canonical zone origins with `cloudflare.list_zones`. Use `cloudflare.get_ai_crawl_report` for requests, paths, bandwidth, or ChatGPT and Perplexity referrals. Reports return up to 100 grouped rows. Referrers require a paid plan, detection IDs require Bot Management, and the zone plan controls available history. User-agent strings alone can be spoofed. [GraphQL Analytics reference](https://developers.cloudflare.com/ai-crawl-control/reference/graphql-api/)
- **HTTP traffic.** Link the zone in the site profile and grant the website agent Cloudflare access to use `sites.http_activity`. With direct access to a zone, call `cloudflare.get_http_report` with the zone's `site_url` and a single `hostname` in that zone. Analytics Read is required. Lookback and available fields vary by plan. Start with 1–24 recent hours. [Cloudflare HTTP analytics](https://developers.cloudflare.com/analytics/graphql-api/tutorials/end-customer-analytics/) and [plan limits](https://developers.cloudflare.com/analytics/graphql-api/limits/).
- **Zone-wide controls.** Read current values with `cloudflare.get_ai_crawl_settings`, then pass only the fields you intend to change to `cloudflare.update_ai_crawl_settings`. Supported controls include the AI bot block mode, search/training/assistant preferences, managed robots.txt and policy sync, and AI Labyrinth. Save the previous values so you can restore them through the same operation. [Bot Management API](https://developers.cloudflare.com/api/resources/bot_management/)
- **Individual crawlers.** Use `cloudflare.list_crawler_blocks` for supported crawlers and existing Edge Webmaster blocks. `cloudflare.set_crawler_block` adds a custom WAF rule for the selected crawler's reported user agent. Roll back by setting `blocked: false`. Each block uses one custom rule slot and is applied in your zone's existing ruleset order. Cloudflare dashboard rules and zone-wide policies can still block the same requests. [WAF rule setup](https://developers.cloudflare.com/waf/custom-rules/create-api/)
- **Agent access.** OAuth **Read and write** permits writes to connected tools when the upstream credential also permits them. Use an automation token with Cloudflare selected and exact HTTPS zone origins, including the trailing slash, to allow only specific zones. Use the saved Cloudflare credential's resource restrictions to cap access for all agents.

Cloudflare Pay Per Crawl billing and the managed canonical redirects for AI training are available in the Cloudflare dashboard. [AI Crawl Control releases](https://developers.cloudflare.com/changelog/product/ai-crawl-control/)

## Bing indexing and sitemaps

Use `bing.get_url_info` to check a page's index details and `bing.get_url_submission_quota` before submitting URLs with `bing.submit_urls`. Supply the verified Bing property and page URLs in that property. Submissions request indexing and consume Bing's quota. To investigate a fetch, use `bing.request_fetch` and then `bing.get_fetch_details`. Use `bing.get_content_submission_quota` and `bing.submit_content` to send published HTML directly. Use `bing.get_crawl_settings` to save the previous 24 hourly rates before changing them with `bing.update_crawl_schedule`. Temporary search result blocks can be listed, added and removed. Sitemap operations include listing, processing details, submitting, and removal. Before removing a sitemap, save its exact URL so you can submit it again if needed. Before removing a site, retain its ownership proof so it can be registered and verified again. [Bing Webmaster API](https://learn.microsoft.com/en-us/bingwebmaster/)

Use `bing.find_ai_performance` for the dashboard location. The AI Performance report is available in Bing Webmaster Tools, where you can select the site and inspect its citations, cited pages and grounding queries. [Bing AI Performance](https://blogs.bing.com/webmaster/2026/2/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview/)

## Updates and rollback

The `ASSETS` binding serves the five generated dashboard scripts from `web/static/`. Keep `assets.run_worker_first` enabled and apply Access to the full dashboard including `/assets/*`. The build also generates `src/frontend.gen.ts`. Deploy the scripts and shell together. See [dashboard delivery](docs/dashboard.md) for verification and cache behavior.

The top-level configuration belongs to new installations. The named staging and production environments are for the maintainer. For these environments, sign in to the `cf` CLI with the correct profile (`CF_PROFILE`, default `personal`). Check both names, origins and database IDs in `wrangler.jsonc` before the first release.

```sh
npm run ship -- access --dry-run
git push origin master
npm run ship -- access
```

Choose the same suite as [local verification](CONTRIBUTING.md#verification). Use `--staging-only` to stop after staging. Live releases require a clean checkout at the pushed master commit. If D1 reports pending migrations, review the SQL and pass `--migrate` for compatible additions. Keep incompatible migrations separate.

The command builds and verifies locally, uploads with `cf workers versions create --prebuilt`, checks bindings against the active version and deploys staging. A disposable Worker checks the exact revision and asset hashes through a service binding. It only returns a status code. A temporary Access application and one-hour service token are scoped to the disposable hostname. The check expires after three minutes. The command removes the Worker, application and token after the check. Existing dashboard Access policies stay in place. Staging uses its own D1 and has no production OAuth KV. Test grant flows with the disposable OAuth fixture in the access suite. The command promotes the same bundle to production and verifies the revision at `/health`. Keep the previous version IDs from its output for rollback. The full CI suite runs on each push.

Apply `0027_setup_retries.sql` before 0.25.0. Two nullable columns retain the original non-secret retry labels on new setup receipts. Earlier receipts still match the original request but cannot recover a lost label. Earlier releases ignore both columns.

Apply `0026_agent_activity.sql` before 0.24.0. It indexes existing tool history and stores session starts and workspace labels. Earlier releases ignore these additions.

Apply migration `0025_agent_websites.sql` before deploying 0.23.0. It adds per-connection assignments. Existing grants remain unchanged until edited. **Before rolling back below 0.23.0**, revoke edited or multi-site website connections and tokens. Older releases read only the original grant, which may include a website the owner later removed. Deploy a compatible fix forward when possible.

Keep a working setup token and the previous Worker version ID before changing Access. Verify login, a read-only MCP call, and tool discovery on staging. If a release fails, roll the Worker back in Deployments, restore the prior Access policies and keep the encryption secret. The grants migration adds a nullable column and is compatible with the previous Worker. Revoke restricted tokens before rolling back to a version that does not enforce grants.

### Verify a live release

Sign in to the deployed site in Chrome. Run a report with a known property and check **Agent access**. If the deployment uses Cloudflare Access, run the repeatable MCP probe with your authenticated session and site identifiers.

```sh
cloudflared access login https://webmaster.example.com >/dev/null
EW_ACCESS="$(cloudflared access token --app https://webmaster.example.com)" \
  BASE=https://webmaster.example.com SITE=https://example.com/ ZONE=https://example.com/ \
  node tests/e2e/production.mjs
```

The probe creates and revokes its own OAuth grants. It checks read/write tool discovery, a rejected write using read-only access, token refresh, and live reports from Google, Bing, and a connected Cloudflare zone. The default probe performs no provider writes. Only enable `EW_REPEAT_BING_HOME=yes` for an authorized public homepage and `EW_REPEAT_CRAWL_POLICY=yes` for an authorized zone whose existing settings you can read back. The repeat submission uses one Bing URL-submission slot. On a free Cloudflare zone, AI referral reporting requires a paid plan.

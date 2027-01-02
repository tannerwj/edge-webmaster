# Edge Webmaster

Run webmaster reports in your browser and give your AI agents access to the same tools. Edge Webmaster runs in your own Cloudflare account. You choose which providers to connect and which sites each agent can use.

Edge Webmaster gives agents a map of the services, properties, and operations they can use. Agents can pair it with their own tools for crawling, audits, site changes, and deployments. [Product vision](docs/vision.md)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/tannerwj/edge-webmaster)

**Before you deploy:** You’ll need a GitHub account, a Cloudflare Workers Paid account for code mode, and a password manager for two secrets. Cloudflare bills usage to your account. [Cloudflare pricing](https://developers.cloudflare.com/dynamic-workers/pricing/)

![Edge Webmaster dashboard showing connected tools, agent activity and the next setup step, using sample data](docs/dashboard.jpg)

## Run your first report

1. Click **Deploy to Cloudflare** above. Choose your repository, Worker name and D1 database. Keep the suggested build and deploy commands.
2. Generate two independent random 32-byte secrets. Save both in your password manager. The Worker uses `DEPLOYMENT_SECRET` to encrypt provider credentials and `SETUP_TOKEN` to unlock the dashboard.
3. Open **your new Worker URL** and enter the setup token. Under **Site reports**, choose **Mobile page speed**, enter a public page URL and click **Run report**. If Google’s shared quota is exhausted, the PageSpeed setup guide walks you through adding your own API key.
4. Open **Connections** when you’re ready to use your own data. Choose a provider, follow its setup guide, and use **Test connection** to see which properties it can access.

For manual installation, provider credentials, upgrades and rollback, see the [deployment guide](DEPLOY.md).

## Give an agent a site to manage

[Give your agent a standing brief](docs/start.md#when-your-agent-already-knows-the-site). Start with `sites.list_sites`, `sites.readiness` and `sites.check_in`. Your agent can use the site repository, CMS and its own task history alongside provider reports. Importing inventory and tasks is optional.

[Take a visual tour](docs/tour.md) or [start with your first site and agent](docs/start.md). Use **Sites → Import sites** to give your website agents a draft template and review up to 20 briefs, property mappings, page lists and sets of buyer questions together. Existing websites are skipped.

When connecting an agent, choose a saved website, **New website** to enter a domain, or **Multiple websites** to combine saved hosts and new domains. Approval saves new sites. For an agent managing several websites, assign each exact host. New sites added later stay private until assigned. In **Agent access**, search for a domain, label or connection code and sort by activity or approval date. Ask the agent for `connection_code` from `search_tools` to identify a particular connection. Use **Manage websites** to label a connection and add, remove or edit one website at a time.

New website grants default to **Manage this site**. The agent can set up missing services, collect reports and send sitemaps and changed URLs. Choose **Manage with submission review** to approve each send, **Read only** for reporting or **Custom access** for individual permissions. An existing read-only connection needs a new authorization for writes. **Sites → Find sites** can help match existing properties. Have the agent confirm the brand, audience, goal and verified facts with you before filling in the profile.

For GA4, select the parent Analytics account by name and ID. A single account is preselected. The [site onboarding playbook](DEPLOY.md#onboard-a-website-from-an-agent) preserves existing links. Search Console, Bing and IndexNow link after verification. GA4 links when its web stream returns a measurement ID. Tracking installation is a separate decision. Use **Reports → Check GA4 Realtime** for the last 30 minutes of activity on the matching stream. **Add recommended** sets daily and weekly monitoring intervals. Your agent can call `sites.refresh_due` at check-in.

Choose **Question style** in the site profile to tailor visibility questions for commerce, a catalog, media or an informational site. Try `sites.suggest_prompts({site_url, question_style: "media", titles: ["Great Expectations"], year: 2027})` to preview ideas without changing the site.

Open [Sites → Priority inbox](docs/sites.md#start-with-the-priority-inbox) or ask an agent to run `return sites.inbox({})` in code mode. It can pick up its current claims and follow the top item's read-only call. Owner decisions have a separate view. [Run a read-only portfolio review](docs/daily-review.md) to combine the three leading items across up to 500 permitted sites.

Ask a connected agent to run this read-only portfolio check in code mode.

```js
const { sites: work, next } = await sites.portfolio({ limit: 10 })
return { work: work.map(({ name, site_url, focus, due }) => ({ name, site_url, focus, due })), next }
```

Open **AI visibility → Studies → Recommendation gaps** to [inspect citations that went to competitors](docs/sites.md#inspect-recommendation-gaps) and check whether a change depends on a single day.

Open **AI visibility → Answer map** to connect buyer questions to pages and firsthand evidence, trace observed searches, and assign a follow-up when a competitor gets recommended. [Map a question to a verified example](docs/sites.md#map-questions-to-pages-and-firsthand-evidence).

Use **AI visibility → Influence** to [plan which cited sources to verify](docs/sites.md#plan-which-cited-sources-to-verify). Compare research plans under effort and cost limits, with each answer counted once.

Use **Reports → Read server logs** to [count access logs locally](docs/logs.md) and trace failed requests, reported AI clients and referring hosts without uploading raw logs.

Use **Pages → Refresh from a build** to [review a partial inventory update](docs/builds.md). A local HTML reader can prepare page and release observations. Check link removals and keep the goals and evidence your agents already recorded.

Use **Pages → Review sitemaps** to [check a sitemap](docs/sites.md#check-a-sitemap) against the inventory, download a draft and see when Google and Bing last read each file.

Use **Pages → Explore internal navigation** to [test a navigation change](docs/sites.md#test-internal-navigation). See which pages depend on a category, preview removing it, then compare an alternative route using the same version of the inventory.

Use **Releases** to compare build or crawler observations with your page inventory and retest live URLs after a deployment. Use **Tasks** to queue work for your agents. A website writer can reserve a task, leave a handoff note or submit evidence for the owner to check. Claims expire automatically. [Read the site operations guide](docs/sites.md) for the work queue, URL inventory, report monitors, AI visibility and repeatable evidence reviews.

## Choose what to connect

| Provider | What you can do | What you need |
| --- | --- | --- |
| AI visibility | Track questions, compare recommendations, inspect source links and verify claims | Paste answers from any engine or authorize specific web search runs with a site’s OpenAI or Perplexity API key |
| Google Search Console | Compare search and generative AI traffic, find search opportunities, inspect URLs and manage sitemaps | Google sign-in or a service account with access to your property |
| Google Analytics 4 | Report on traffic channels, compare periods and query realtime data | The same Google connection, with access to a GA4 property |
| Bing Webmaster Tools | Check indexing and crawl status, manage verification, sitemaps and submissions, and compare AI citations and grounding queries | Verified property and API key for live operations. AI Performance uses saved dashboard exports |
| Microsoft Clarity | Check dead clicks, repeated clicks, quick returns and browser errors alongside search, performance and conversion evidence | A project export token per site and a public URL inventory |
| PageSpeed Insights and CrUX | Run mobile or desktop lab tests and look up real-user performance and history | Public URL for a lab test. A Google API key and sufficient traffic for CrUX |
| Cloudflare AI Crawl Control | [Investigate HTTP traffic and errors](docs/sites.md#investigate-http-traffic). See crawler requests, paths, bandwidth and referrals. Manage crawler policies and individual blocks | A Cloudflare API token scoped to your zones. Some analytics depend on the zone plan |
| IndexNow | Notify participating search engines when URLs change | A verification key file hosted on each site you submit |

## Connect an agent

Open **Agent access**, copy the MCP URL and add it to an OAuth-capable client. Choose a website and review its permissions, or select portfolio access. For a portfolio agent, provider reads with workspace writes let it maintain local evidence and queue submissions. Direct access also allows provider writes with a write scope. Review or revoke each approval under **Your connected agents**.

Existing installations can enable the consent flow by adding the OAuth storage binding and checking their Access routes. For scheduled jobs, open **Automation tokens** to choose a lifetime, permissions, connectors, and optional site restrictions. Both OAuth clients and automation tokens use `/mcp`. [Enable agent sign-in](DEPLOY.md#enable-agent-sign-in)

In **Site reports**, choose a report and property, then click **Copy task for agent**. Paste it into the connected client to run the same report there. Code mode gives agents a compact tool catalog. `search_tools` discovers available operations, and `execute` runs JavaScript against the permitted connectors. With your approval, agents can send private reports to this deployment’s maintainer using `feedback_submit`. Send a short note or include what you tried, what you expected, what happened, and any workaround. A caller can reuse a submission key to recover the same receipt after a timeout. The dashboard’s account menu also has **Send feedback**. Set `MCP_MODE=raw` to list operations directly. [Agent setup and troubleshooting](DEPLOY.md#give-an-agent-access)

## Use a playbook

Use **Delegate a task** on any site overview. Agents can start with `sites.check_in({site_url})` for a current handoff and use its `next_since` on their next visit. `portfolio_review` covers all granted websites.

Ask an MCP-connected agent to retrieve `content_opportunities` and run it for your Search Console property. Use the MCP prompt picker or call `get_playbook` with the playbook name. Call the tool without a name to browse the catalog. [How playbooks improve](docs/playbooks.md)

## Local development

Use Node.js 24. Run the following commands from the repository root. On npm 12, the project allows Git dependencies declared directly in `package.json` for the pinned quality checker. Its secret scanner has a version-specific install script approval. Review that pin when upgrading the scanner.

```sh
npm ci
npx wrangler d1 migrations apply DB --local --env=""
npm run dev -- --local --env="" --var SETUP_TOKEN:local-development-only
```

Open the localhost URL printed by Wrangler and unlock it with `local-development-only`. After changing the dashboard, run `npm run build` to regenerate the [application shell and scripts](docs/dashboard.md) served by the Worker.

Run `npm run verify` for a quick build, all unit tests, quality checks and a local Worker smoke test. Use `npm run verify -- access` for consent and grants, `npm run verify -- onboarding` for property setup, or `npm run verify -- full` for the complete suite used in CI. The browser checks detect Chrome automatically. Set `CHROME_BIN` to override the executable. All fixtures use disposable local storage.

[Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)

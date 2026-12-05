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

## Choose what to connect

| Provider | What you can do | What you need |
| --- | --- | --- |
| Google Search Console | See search queries, clicks and impressions, inspect URLs, and manage sitemaps | Google sign-in or a service account with access to your property |
| Google Analytics 4 | Report on traffic channels, compare periods and query realtime data | The same Google connection, with access to a GA4 property |
| Bing Webmaster Tools | Manage site verification and sitemaps, check indexing and crawl status, and submit URLs | Bing Webmaster API key and a verified site |
| PageSpeed Insights and CrUX | Run mobile or desktop lab tests and look up real-user performance and history | Public URL for a lab test. A Google API key and sufficient traffic for CrUX |
| Cloudflare AI Crawl Control | See crawler requests, paths, bandwidth and referrals. Manage crawler policies and individual blocks | A Cloudflare API token scoped to your zones. Some analytics depend on the zone plan |
| IndexNow | Notify participating search engines when URLs change | A verification key file hosted on each site you submit |

## Connect an agent

Open **Agent access**, copy the MCP URL and add it to an OAuth-capable client. When your browser opens, choose read-only or read/write access for the connected tools. Review or revoke each approval under **Your connected agents**.

Existing installations can enable the consent flow by adding the OAuth storage binding and checking their Access routes. For scheduled jobs, open **Automation tokens** to choose a lifetime, permissions, connectors, and optional site restrictions. Both OAuth clients and automation tokens use `/mcp`. [Enable agent sign-in](DEPLOY.md#enable-agent-sign-in)

In **Site reports**, choose a report and property, then click **Copy task for agent**. Paste it into the connected client to run the same report there. Code mode gives agents a compact tool catalog. `search_tools` discovers available operations, and `execute` runs JavaScript against the permitted connectors. With your approval, agents can send private reports to this deployment’s maintainer using `feedback_submit`. Send a short note or include what you tried, what you expected, what happened, and any workaround. A caller can reuse a submission key to recover the same receipt after a timeout. The dashboard’s account menu also has **Send feedback**. Set `MCP_MODE=raw` to list operations directly. [Agent setup and troubleshooting](DEPLOY.md#give-an-agent-access)

## Use a playbook

Ask an MCP-connected agent to retrieve `content_opportunities` and run it for your Search Console property. Use the MCP prompt picker or call `get_playbook` with the playbook name. Call the tool without a name to browse the catalog. [How playbooks improve](docs/playbooks.md)

## Local development

Use Node.js 24. From the repository root:

```sh
npm ci
npm run build
npx wrangler d1 migrations apply DB --local --env=""
npm run dev -- --local --env="" --var SETUP_TOKEN:local-development-only
```

Open the localhost URL printed by Wrangler and unlock it with `local-development-only`. After changing the dashboard, run `npm run build` to regenerate the HTML served by the Worker.

```sh
npm run typecheck
npm test
npm run gates -- --with-size
npm run test:e2e
```

The end-to-end suite creates a disposable local Worker and D1 database. Set `CHROME_BIN` to your Chrome executable to include desktop and mobile browser checks.

[Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)

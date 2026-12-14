# Edge Webmaster product vision

Edge Webmaster connects the agents that manage your websites to the webmaster, search, analytics, and SEO services you already use. The dashboard is where you connect accounts and manage access. MCP gives agents a catalog of available operations, a way to inspect which sites and properties the connected accounts can reach, and permission to make the changes you authorize.

## What belongs in a connector

- **Discover services and properties.** Show what is connected, which sites the provider can see, which operations the agent can call, and what setup or verification is missing.
- **Use provider capabilities.** Read reports, check provider-reported indexing or crawl status, add a site, get ownership proof, and submit a sitemap. Return the provider's status and any remaining steps so the agent can continue.
- **Keep access explicit.** Respect the connected account's provider permissions and the agent's grant. A site's appearance in one service says nothing about access or ownership in another.
- **Prefer documented APIs.** When a provider only offers a dashboard or form, point the agent there and describe the remaining step.

## Where the agent takes over

Site builds, deployments, website crawling, content changes, and audits belong in the agent's workflow. An optional skill or MCP prompt can guide that workflow. For example, it can tell an agent to collect audit findings with a crawler or browser, use Edge Webmaster to check Search Console and Bing, make changes through the site's repo and deployment tools, and then submit an updated sitemap. Edge Webmaster supplies the provider operations and their results.

## Provider operations

Cloudflare AI Crawl Control and Bing Webmaster Tools both fit when their APIs give agents a way to work on a site they manage. See the [connection guide](../DEPLOY.md#cloudflare-ai-crawl-control) for setup, scope, supported operations, and rollback. Bing AI Performance provides a dashboard report for citations and grounding queries. Agents can locate that report through the connector, import owner-supplied export tables and compare saved periods. Each comparison retains the exact property and reporting dates. [Bing AI Performance](https://blogs.bing.com/webmaster/2026/2/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview/)

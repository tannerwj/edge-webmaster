# SEO playbooks

Playbooks are starting points for agents working on a site. An agent can pick a playbook, adapt it to the evidence and available tools, and explain why it took a different approach. Edge Webmaster supplies provider data and operations. The agent can use the site’s repo, CMS, or research tools as its task requires.

## Try one

> Use the Edge Webmaster content opportunities playbook for `sc-domain:example.com`. I care about qualified signups. Show me which existing pages to improve and where there is a credible case for something new.

Use **Find content opportunities** in your MCP client's prompt picker or ask your agent to call `get_playbook` with `name: "content_opportunities"` and your exact `site_url`. **Review search performance** is also available. Start with a read-only connection for research.

After a run, look at the evidence and decide what to adopt. The agent can flag assumptions, missing data, and deviations. If you want an improvement logged, authorize it to send a short note through `feedback_submit` with the playbook name and revision in the title. For example, a note about `content_opportunities v1` could explain that a 12-month result was distorted by a migration and suggest comparing equivalent post-migration periods. The note goes to the deployment's private feedback inbox.

## Revise from evidence

1. Review feedback for a specific revision. Compare outcomes, recurring blockers, useful exceptions, and the steps agents repeatedly had to reinterpret.
2. Turn a lesson into a concrete change. For example, add a migration check before comparing periods. Keep hypotheses and site-specific preferences out of shared defaults until there is evidence they generalize.
3. Update the [playbook definition](../src/playbooks.ts), bump its revision, and describe what changed in the pull request. Try it on a site with useful data and on one with sparse or unavailable data. Check that the prompt and fallback tool return the same instructions.
4. After following a recommendation, compare comparable periods and record what happened. Note other changes and seasonal factors before attributing a result to the playbook.

Keep raw search reports, private site details and credentials out of feedback. Publishing, indexing requests, and configuration changes use the user's ordinary authorization and approval process.

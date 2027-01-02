# SEO playbooks

Playbooks are starting points for agents working on a site. An agent can pick a playbook, adapt it to the evidence and available tools, and explain why it took a different approach. Edge Webmaster supplies provider data and operations. The agent can use the site’s repo, CMS, or research tools as its task requires.

## Delegate from a website

In **Sites**, open a website and find **Delegate a task**. Select a playbook and choose a scope. The preview shows the exact brief to paste into an MCP client. Website onboarding defaults to setting up missing services and sending verified sitemaps under the site grant. Choose a review-only brief to inspect saved evidence. Other playbooks default to saved evidence with an option to allow collection and relevant workspace updates. None of these briefs permits paid runs. A prompt describes a task. Actual authority comes from the agent's connection and the owner's instructions.

| Playbook | What the agent should bring back |
| --- | --- |
| `portfolio_review` | Priorities combined across all pages of permitted sites |
| `site_check_in` | Changes since the last visit, evidence freshness and the next decision |
| `task_handoff` | An authorized claim, acceptance evidence or a precise handoff note for the next operator |
| `site_onboarding` | Missing context, unconfirmed property links and the smallest useful baseline |
| `url_investigation` | A page diagnosis and a way to test it |
| `inventory_update` | A partial inventory comparison, affected evidence and the receipt for any authorized updates |
| `sitemap_review` | A comparison of sitemap entries, inventory coverage and provider processing with a proposed correction |
| `navigation_review` | A before-and-after comparison of internal routes with a safer alternative for review |
| `log_investigation` | Failed requests and crawler or referral signals from locally summarized server logs |
| `traffic_investigation` | Affected paths, error timing and a follow-up window for HTTP traffic changes |
| `release_review` | Confirmed release details, changed URLs and any owner review links |
| `visibility_study` | Five audience questions from real site evidence and a repeatable sampling plan |
| `bing_ai_review` | Matched changes in exported Bing AI citations and the URLs to investigate |
| `answer_map` | The page answering a buyer’s question, observed search terms and missing firsthand evidence |
| `source_review` | A shortlist of sources to verify, uncovered questions and an alternative under the same constraints |
| `recommendation_gaps` | Attributes and sources behind competing recommendations |
| `verify_claims` | Primary evidence, independent support and contradictions |
| `experiment_review` | A measurement plan or result with caveats and a proposed decision |

Call `get_playbook` with a name from the table. The portfolio accepts no arguments. Other rows take `site_url` as a saved HTTPS root. The page investigation also takes an exact `url` on that host. A read-only agent should report the missing information or remaining operator steps when the workflow mentions a write.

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

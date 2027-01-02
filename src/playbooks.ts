import { validate } from "./effects/program";
import { agentWorkflows } from "./agent-workflows";
import { obj, type ToolDef } from "./registry";
import { OpError, str } from "./util";

const siteArgument = { name: "site_url", description: "Exact Search Console property, e.g. sc-domain:example.com" };

interface Playbook {
  name: string;
  title: string;
  description: string;
  revision: number;
  arguments: { name: string; description: string; required: boolean }[];
  instructions: (args: Record<string, unknown>) => string;
}

const playbooks: Playbook[] = [
  ...agentWorkflows,
  {
    name: "performance_review",
    title: "Review search performance",
    description: "Compare search performance across periods and review top queries, pages and sitemaps.",
    revision: 2,
    arguments: [
      { ...siteArgument, required: true },
      { name: "days", description: "Period length in days (default 28)", required: false },
    ],
    instructions: args => {
      const site = str(args.site_url).trim() || "the site";
      const days = str(args.days) || "28";
      return `Run a performance review for ${site} over the last ${days} days. Call gsc_performance_review (gsc.performance_review in code mode). Summarize changes versus the previous period, top queries and pages, and sitemap issues. Use gsc_find_opportunities for paired query and page evidence and gsc_get_ai_performance for Google's generative AI scope where available. Separate recommendation claims from observed clicks and impressions. Interpret their position in context with intent, device and the existing landing page.`;
    },
  },
  {
    name: "content_opportunities",
    title: "Find content opportunities",
    description: "Use Search Console and the site's content inventory to decide what to improve or create.",
    revision: 1,
    arguments: [{ ...siteArgument, required: false }],
    instructions: args => `
Use this playbook as a starting point. Adapt it to the site's audience, goals, available evidence and the user's instructions. Explain any material changes to the approach.

1. Confirm the authorized Search Console property. ${str(args.site_url).trim() ? `The requested property is ${str(args.site_url).trim()}.` : "Ask the user if you cannot infer the intended property."} Use search_tools to check whether Search Analytics is available. If blocked, explain what access is missing and continue only with evidence you can obtain.
2. Start with up to 12 months of finalized Google web search data. Set start_date and end_date explicitly when calling gsc_query_search_analytics (gsc.query_search_analytics in code mode). Start with query-level rows and pull query and page together for promising groups. Separate branded from non-branded searches when relevant. Check recent trends, seasonality and device or country differences if they could change a decision. Keep tool calls and returned rows focused.
3. Group queries by likely reader intent. Compare the landing pages with the site's public sitemap, CMS inventory or repo as available. Inspect the actual content before treating a topic as a gap. Search Console returns top rows and can omit queries. Record date ranges, sample limits and missing evidence.
4. Give a short prioritized list with query group, intent, impressions, clicks, current landing page, recommended action and confidence. Consider updating an existing page, improving internal links, consolidating overlaps or creating a page. Explain what original material would help the reader and how to measure the result. If the evidence is thin, say so and propose the next check.
5. If the user asks for a draft, verify key claims with primary sources and draw on the site's firsthand material. Ask for missing product or audience facts. Use the site's own publishing workflow only when authorized. Recommend a follow-up date and comparable Search Console metrics after any changes.`.trim(),
  },
];

export function playbookCatalog() {
  return playbooks.map(({ name, title, description, arguments: fields }) => ({ name, title, description, arguments: fields }));
}

export function getPlaybook(name: string, args: Record<string, unknown>) {
  const playbook = playbooks.find(item => item.name === name);
  if (!playbook) throw new OpError("Choose a listed playbook.");
  const label = `${playbook.name} v${playbook.revision}`;
  const review = `At the end, briefly note what helped, what was missing, or what you changed in this workflow. If the user authorizes sharing that feedback, use feedback_submit with "${label}" in the title, the relevant step, and the suggested change. The body accepts 16,000 characters with headings and line breaks. Keep credentials, raw reports and tool arguments out of feedback.`;
  return {
    name,
    title: playbook.title,
    description: playbook.description,
    revision: playbook.revision,
    instructions: `# ${playbook.title} (${label})\n\n${playbook.instructions(args)}\n\n${review}`,
  };
}

export const playbookTool: ToolDef = {
  name: "get_playbook",
  namespace: "playbook",
  description: "List available workflows or retrieve one by name. Start with site_onboarding for a new domain or site_check_in for an existing site. Use visibility_study to sample AI answers.",
  inputSchema: obj({
    name: { type: "string", description: "Playbook name. Leave blank to list available playbooks." },
    site_url: { type: "string", description: "Saved HTTPS website. The performance_review and content_opportunities workflows take a Search Console property." },
    url: { type: "string", description: "Page on the saved website for url_investigation." },
    days: { type: "string", description: "Optional period length for performance_review." },
  }),
  write: false,
  handler: (_, args) => validate(() => {
    const name = str(args.name).trim();
    return name ? getPlaybook(name, args) : { playbooks: playbookCatalog() };
  }),
};

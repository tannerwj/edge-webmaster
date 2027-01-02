export const WORKFLOWS = {
  portfolio_review: {
    title: "Prioritize all my websites",
    description: "Rank issues, decisions and upcoming measurements across the authorized portfolio.",
  },
  site_check_in: {
    title: "Resume work on a website",
    description: "Check the latest changes against the site goal, evidence freshness and outstanding work.",
  },
  task_handoff: {
    title: "Pick up a website task",
    description: "Check existing claims, reserve one task and submit verifiable evidence for review.",
  },
  site_onboarding: {
    title: "Set up a website",
    description: "Check permissions, verify and link approved services, send or propose submissions and collect the first reports.",
  },
  url_investigation: {
    title: "Investigate a page",
    description: "Trace an exact URL across indexing, search visibility, internal links, conversions and releases.",
  },
  inventory_update: {
    title: "Refresh the page inventory",
    description: "Preview build observations, review removed links and preserve page goals and firsthand evidence.",
  },
  sitemap_review: {
    title: "Check sitemap coverage",
    description: "Compare a supplied file to the site inventory, review omissions and check search engine processing.",
  },
  navigation_review: {
    title: "Test an internal link change",
    description: "Trace recorded routes and simulate removing a page or adding a new route before a release.",
  },
  log_investigation: {
    title: "Investigate server logs",
    description: "Review local access log counts, compare complete days and trace failed requests to known pages.",
  },
  traffic_investigation: {
    title: "Investigate HTTP traffic",
    description: "Trace changes in requests, server errors and missing pages to a host, release or reporting gap.",
  },
  release_review: {
    title: "Review a deployment",
    description: "Check changed URLs, record evidence and prepare any justified submission for owner review.",
  },
  visibility_study: {
    title: "Design a buyer question study",
    description: "Choose commercial questions, fix a repeatable sampling plan and check what evidence is missing.",
  },
  bing_ai_review: {
    title: "Trace Bing AI citations",
    description: "Review reported grounding queries, cited pages and meaningful changes between exported periods.",
  },
  answer_map: {
    title: "Map buyer questions to evidence",
    description: "Inspect observed searches, page matches and firsthand evidence for a buyer’s decision.",
  },
  source_review: {
    title: "Plan source research",
    description: "Compare overlapping external citations and prioritize what to verify within the available time and cost.",
  },
  recommendation_gaps: {
    title: "Find recommendation gaps",
    description: "Identify where another brand is preferred, inspect cited publishers and plan a measurable test.",
  },
  verify_claims: {
    title: "Verify brand claims",
    description: "Check sources for incorrect, outdated or disputed product claims and record supporting evidence.",
  },
  experiment_review: {
    title: "Measure a change",
    description: "Register a hypothesis, check measurement windows and weigh the result against the goal.",
  },
} as const;
export type Workflow = keyof typeof WORKFLOWS;

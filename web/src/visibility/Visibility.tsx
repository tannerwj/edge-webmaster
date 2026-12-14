import { Link } from "../components/nav";
import type { Context } from "../sites/client";
import { Studies } from "../studies/Studies";
import { Questions } from "./Questions";
import { Answers } from "./Answers";
import { ReviewAnswer } from "./ReviewAnswer";
import { Summary } from "./Summary";
import { Positioning } from "./Positioning";
import { Influence } from "./Influence";
import { Runs } from "./Runs";
import { lab } from "./shared";
import "./visibility.css";

const sections = { "": "Summary", questions: "Questions", studies: "Studies", answers: "Answers", positioning: "Positioning", influence: "Influence", runs: "API runs" };

export function Visibility({ site, section = "" }: { site: Context; section?: string }) {
  const [slug, id] = section.split("/");
  const page = slug && Object.hasOwn(sections, slug) ? slug : "";
  return <div className="lab">
    <nav className="sub-nav" aria-label="AI visibility">{Object.entries(sections).map(([path, label]) =>
      <Link key={path} href={lab(site.site_url, path)} aria-current={page === path ? "page" : undefined}>{label}</Link>)}</nav>
    {page === "" && <Summary site={site} />}
    {page === "questions" && <Questions site={site} />}
    {page === "studies" && <Studies site_url={site.site_url} id={id} />}
    {page === "answers" && (id ? <ReviewAnswer site={site} id={id} /> : <Answers site={site} />)}
    {page === "positioning" && <Positioning site={site} />}
    {page === "influence" && <Influence site={site} />}
    {page === "runs" && <Runs site={site} />}
  </div>;
}

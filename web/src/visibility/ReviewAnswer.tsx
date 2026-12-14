import { useState } from "react";
import { SENTIMENTS, type Answer, type Association, type Review } from "../../../src/visibility/model";
import { additionalNames, mentions } from "../../../src/visibility/extract";
import { Link, navigate } from "../components/nav";
import { CopyButton } from "../components/CopyButton";
import { External } from "../sites/FindingView";
import { field, useData, workspace, type Context } from "../sites/client";
import { Progress, quantity, useAction, when } from "../sites/shared";
import { evidence, lab } from "./shared";

function Original({ item, site_url }: { item: Answer; site_url: string }) {
  return <article className="card original">
    <div className="card-head"><h2>{item.engine}{item.model && " · " + item.model}</h2>
      <CopyButton value={item.answer} label="Copy text" /></div>
    <small>{when(item.observed_at)} · {item.channel === "api" ? "API run" : "Imported answer"}</small>
    <p className="question-preview">{item.question}<small>{[item.market, item.language, "Intent " + item.intent + "/5"].filter(Boolean).join(" · ")}</small></p>
    <p className="answer-text">{item.answer}</p>
    <h3>Cited links ({item.citations.length})</h3>
    {item.citations.map(url => <p key={url} className="small"><External url={url} /> · <Link href={lab(site_url, "evidence") + "?source=" + encodeURIComponent(url)}>Check source</Link></p>)}
    {!!item.searches.length && <><h3>Engine searches</h3>{item.searches.map(s => <p key={s}>{s}</p>)}</>}
    {!!item.followups.length && <><h3>Follow-up questions</h3>{item.followups.map(s => <p key={s}>{s}</p>)}</>}
  </article>;
}

function AssociationFields({ brand, index, saved }: { brand: string; index: number; saved?: Association }) {
  const [enabled, setEnabled] = useState(!!saved);
  return <div className="lab-item">
    <label className="inline-check"><input type="checkbox" name={"include-" + index} checked={enabled}
      onChange={e => setEnabled(e.target.checked)} />Tag {brand}</label>
    {enabled && <>
      <label>Sentiment about {brand}<select name={"sentiment-" + index} defaultValue={saved?.sentiment ?? "neutral"}>
        {SENTIMENTS.map(s => <option key={s}>{s}</option>)}</select></label>
      <label>Attributes, comma separated<input name={"attributes-" + index} defaultValue={saved?.attributes.join(", ")}
        placeholder="affordable, easy to use" /></label>
      <label>Supporting quote for {brand}<textarea name={"quote-" + index} defaultValue={saved?.evidence} maxLength={600} required /></label>
    </>}
  </div>;
}

function parseTags(form: FormData, brands: string[]) {
  return brands.flatMap((brand, i) => form.has("include-" + i) ? [{
    brand, sentiment: field(form, "sentiment-" + i), evidence: field(form, "quote-" + i),
    attributes: field(form, "attributes-" + i).split(",").map(s => s.trim()).filter(Boolean),
  }] : []);
}

function CheckFacts({ site, review }: { site: Context; review: Review | null }) {
  const facts = site.profile.facts;
  if (!facts.length) return <small>Add verified facts in the site profile to check answers against them.</small>;
  return <details open={!!review?.fact_issues.length}>
    <summary>Check claims against {quantity(facts.length, "verified fact")}</summary>
    <small>Paste the exact conflicting claim under each affected fact. Leave the others blank.</small>
    {facts.map((fact, index) => <label key={fact}>{fact}
      <textarea name={"fact-" + index} maxLength={600} defaultValue={review?.fact_issues.find(i => i.fact === fact)?.claim} /></label>)}
  </details>;
}

function savedExtras(site: Context, item: Answer) {
  return (item.review?.additional_brands ?? []).filter(name => {
    try { return additionalNames(site, item.answer, [name]).length === 1; }
    catch { return false; }
  });
}

function OtherBrands({ site, item, extras, change }: {
  site: Context; item: Answer; extras: string[]; change: (names: string[]) => void;
}) {
  const [text, set] = useState("");
  const [error, report] = useState("");
  function add() {
    try {
      change(additionalNames(site, item.answer, [...extras, text]));
      set(""); report("");
    } catch (e) { report(e instanceof Error ? e.message : "Choose a name in the answer."); }
  }
  return <details>
    <summary>Other brands in this answer ({extras.length})</summary>
    <small>Include additional competitors so the rank order reflects the answer. This leaves your site profile unchanged.</small>
    {extras.map(b => <div className="suggestion" key={b}>{b}
      <button type="button" className="ghost btn-small" onClick={() => change(extras.filter(v => v !== b))}>Remove {b}</button>
    </div>)}
    <label>Additional brand name<input type="text" value={text} maxLength={80}
      onChange={e => set(e.target.value)} onKeyDown={e => {
        if (e.key === "Enter") { e.preventDefault(); if (text.trim()) add(); }
      }} /></label>
    <button className="ghost btn-small" type="button" disabled={!text.trim() || extras.length >= 10} onClick={add}>Include brand</button>
    {error && <p className="result-bad" role="alert">{error}</p>}
  </details>;
}

function Editor({ item, site, reload }: { item: Answer; site: Context; reload: () => void }) {
  const tracked = mentions(site, item.answer);
  const [extras, edit] = useState(() => savedExtras(site, item));
  const brands = [...tracked, ...extras];
  const review = item.review;
  const [chosen, setChosen] = useState(review?.recommendations.filter(b => brands.includes(b)) ?? []);
  const [none, setNone] = useState(review?.recommendations.length === 0);
  const { busy, submit, status } = useAction();
  const { data } = useData<{ answers: { id: string }[] }>("list_answers", { site_url: site.site_url, unreviewed: true, limit: 2 });
  const next = data?.answers.find(a => a.id !== item.id);
  const changed = item.needs_recheck || item.mentions.join("\n") !== [...tracked, ...savedExtras(site, item)].join("\n") || review?.fact_issues.some(issue => !site.profile.facts.includes(issue.fact));
  return <form className="card" onSubmit={submit(async form => {
    const fact_issues = site.profile.facts.flatMap((fact, i) => {
      const claim = field(form, "fact-" + i);
      return claim ? [{ claim, fact }] : [];
    });
    if (!chosen.length && !none) throw new Error("Rank the recommendations or select none.");
    await workspace("review_answer", {
      site_url: site.site_url, id: item.id, revision: item.revision,
      review: { recommendations: chosen, additional_brands: extras, associations: parseTags(form, brands), fact_issues, note: field(form, "note") },
    });
    if (next && form.has("next")) {
      navigate(evidence(site.site_url, next.id));
      window.scrollTo({ top: 0 });
    } else reload();
  })}>
    <div className="card-head"><h2>Review answer</h2>{review && <span className="pill pill-ok">Reviewed · v{item.revision}</span>}</div>
    {changed && <p role="alert">The site profile changed. Saving will update brand matches and replace tags for removed brands or facts.</p>}
    <h3>Who did it recommend?</h3>
    <p className="muted small">Select brands in order of preference. Only include explicit endorsements.</p>
    <OtherBrands site={site} item={item} extras={extras} change={names => {
      edit(names); setChosen(chosen.filter(name => tracked.includes(name) || names.includes(name)));
    }} />
    <div className="row">{brands.map(brand => {
      const position = chosen.indexOf(brand);
      return <button key={brand} type="button" className={position < 0 ? "ghost" : ""} aria-pressed={position >= 0}
        onClick={() => { setNone(false); setChosen(position < 0 ? [...chosen, brand] : chosen.filter(b => b !== brand)); }}>
        {position >= 0 && position + 1 + ". "}{brand}</button>;
    })}</div>
    {!brands.length && <small>No tracked brand was mentioned. Check the site name, aliases and competitors in Profile.</small>}
    <label className="inline-check"><input type="checkbox" checked={none} onChange={e => {
      setNone(e.target.checked); if (e.target.checked) setChosen([]);
    }} />No brand recommended</label>
    {!!brands.length && <h3>What was each brand known for?</h3>}
    {brands.map((brand, i) => <AssociationFields key={brand} brand={brand} index={i} saved={review?.associations.find(a => a.brand === brand)} />)}
    <CheckFacts site={site} review={review} />
    <label>Review note<textarea name="note" maxLength={1000} defaultValue={review?.note} /></label>
    {next && <label className="inline-check"><input name="next" type="checkbox" />Open the next unreviewed answer after saving</label>}
    <button disabled={busy}>Save review</button>
    {status}
  </form>;
}

export function ReviewAnswer({ site, id }: { site: Context; id: string }) {
  const { data, error, reload } = useData<Answer>("get_answer", { site_url: site.site_url, id });
  return <>
    <Link href={lab(site.site_url, "answers")}>← Answer history</Link>
    {!data ? <Progress error={error} retry={reload} /> :
      <div className="site-overview review-layout"><Original item={data} site_url={site.site_url} /><Editor item={data} site={site} reload={reload} /></div>}
  </>;
}

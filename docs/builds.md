# Refresh pages after a build

Use **Pages → Refresh from a build** or the `inventory_update` playbook. A partial update can replace a title, a digest of the main content, a significant edit date or a complete list of internal links. The site’s preferred URL, indexing goal, topic, intent and firsthand evidence stay in place. Unlisted pages are untouched. Use a separate release check to compare observed directives and canonicals with those goals.

## From local HTML

From the Edge Webmaster checkout with dependencies installed, point the optional helper at the static, public output of the site. Run the summary first.

```sh
node scripts/inspect-build.mjs --dir ../example/dist --site https://example.org/ --paths clean
```

Check the URL mapping against the actual hosting rules. All modes map `index.html` to `/` and `plans/index.html` to `/plans/`. For `plans.html`, choose `--paths html` for `/plans.html` (default), `--paths clean` for `/plans`, or `--paths slash` for `/plans/`. A collision stops the export. Use another source if your framework routes differently.

```sh
node scripts/inspect-build.mjs --dir ../example/dist --site https://example.org/ --paths clean \
  --output inventory --batch 1 --label "Pricing build 42" > inventory-1.json
node scripts/inspect-build.mjs --dir ../example/dist --site https://example.org/ --paths clean \
  --output release --batch 1 > release-1.json
```

- Read `inventory_batches` and `release_batches` in the summary. Repeat for each numbered batch. Review the files locally for private URLs or sensitive titles before sharing. Keep exports outside the published site. Preserve the exact file bytes for retries.
- The helper reads UTF-8 HTML using [parse5](https://parse5.js.org/functions/parse5.parse.html) without evaluating JavaScript, following symlinks or making requests. It skips hidden entries, dependency directories and unsupported paths. Use up to 10,000 files, 2 MB per HTML file and 256 MB in total.
- Inventory suggestions exclude common error pages, conflicting or unclear canonicals, remote base URLs and observed noindex directives. The content digest uses SHA-256 of normalized main text when there is a single nonempty `main`. It omits navigation, forms, scripts, styles, sidebars, footers and explicitly hidden content. Keep the same extraction method across builds. Missing content stays unknown.
- Add `--include-links` only if the static markup contains the complete internal navigation. A filtered or oversized internal link list is withheld. The helper strips fragments, excludes external destinations and never infers link absence from a missing build file. Omit the flag for client-rendered navigation.
- The release output is a JSON array for **Releases → Preview**. It reports observed title presence, a checked canonical, generic noindex if present and JSON-LD syntax failures. [Robots metadata](https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag) can differ by crawler and may also appear in headers. Static HTML cannot establish actual HTTP responses, live rendered output, schema validity or indexing. Leave the complete-export checkbox off until you verify full coverage.

## From an agent

Use the inventory export as the request body or construct one from authorized evidence. Pass the actual time of observation in Unix seconds. The optional `modified_at` is the time of a significant content change. File timestamps and deployment times are unreliable substitutes.

```js
const batch = {
  site_url: "https://example.org/",
  label: "Pricing build 42",
  observed_at: 1793908800,
  pages: [
    { url: "/pricing/", title: "Plans for teams", links: ["/signup/", "/compare/"] },
    { url: "/compare/", modified_at: 1793905200 }
  ]
}
const preview = await sites.plan_inventory(batch)
return { run: preview.run, rows: preview.rows, next: preview.next }
```

Use up to 100 pages with up to 250 internal links each and 2,500 total. Send smaller batches if they cover more than 5,000 existing links or reach the request limit. For large results, page with `offset` and `limit` and return only the needed rows from code mode.

1. Check each page in the preview. A supplied `links` array replaces that page's entire outgoing list. An empty list removes every outgoing internal link. Omit the field when uncertain. The preview includes counts and up to three example URLs per direction. For a full comparison inspect `sites.get_page`.
2. New pages default to skipped. After verifying they should be indexed, preview again with `add_new: true` to include them. A retired page, older observation, earlier modification date or attempted replacement of protected links blocks the batch. Resolve the discrepancy or omit the affected observation.
3. Only with authorization, pass the same inputs plus `digest: preview.run.digest` to `sites.apply_inventory`. The update and its receipt are atomic. Changed inputs, site revisions or conflicting page revisions require another preview. Repeating a successful request returns the existing receipt. Unchanged pages keep their original revision and observation time.
4. Read `sites.inventory_history` or `sites.get_inventory_update({ site_url, id })` to verify the receipt. Review affected answers via `sites.answer_coverage({ site_url, state: "recheck" })`. Revisit the original evidence, refresh relevant reports and check unexpected navigation changes before any submission.

Use `sites.record_pages` for URL-only additions or a deliberate full record replacement after reading the current revision. A build update records evidence inside Edge Webmaster. It does not publish files, change the site or send URLs to search providers.

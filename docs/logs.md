# Inspect server traffic without uploading access logs

Open **Reports → Read server logs**. Select one plain UTF-8 file and a UTC day. Choose **Count locally**. The browser counts matching requests on the device. Expand **Inspect the outgoing data** before choosing **Validate counts**. Saving is a separate step. Only mark a finished UTC day complete when the file covers the entire intended source and time window.

## What leaves the device

The submitted object contains a UTC day, format, completeness flag, a fingerprint of the website's public page list, numeric counts, page indices and fixed client labels. The browser and command-line helper discard IP addresses, query strings, raw request paths, referrer URLs, user-agent strings, cookies and other line data. **Do not put the original log into an agent prompt or MCP request.** Every agent with site access can read the saved summaries.

URL detail is limited to 200 public pages already recorded for the exact host. Intent and recent observation select the pages. A numeric reference points to an entry in that ordered list. Only exact path matches after dropping the query and fragment have page counts. Other eligible requests contribute to host totals. A change in the list requires a fresh local summary. Missing rows do not establish zero traffic.

## Formats

- **JSON lines** uses one object per line. Supply the hostname without scheme, path starting with a slash, method, numeric status, timestamp with offset, user agent and referrer. Use explicit empty strings for absent headers.
- **Cloudflare Logpush** reads the [HTTP request fields](https://developers.cloudflare.com/logs/logpush/logpush-job/datasets/account/http_requests/) `ClientRequestHost`, `ClientRequestPath`, `ClientRequestMethod`, `EdgeResponseStatus`, `EdgeStartTimestamp`, `ClientRequestUserAgent` and `ClientRequestReferer`. Select one JSON object per line with RFC 3339 timestamps.
- **Apache Combined** follows the [standard combined format](https://httpd.apache.org/docs/current/logs.html#combined). It has no host field. Confirm the log belongs exclusively to this hostname before using it. Split multi-host files locally using a trusted source of host information.

```json
{"host":"example.org","timestamp":"2026-11-01T10:20:30Z","method":"GET","path":"/plans","status":200,"user_agent":"OAI-SearchBot/1.0","referrer":""}
```

Only GET and HEAD responses in the 200–599 range count. Unparseable lines, unsupported fields, other dates, other hosts and other methods are reported separately on the device. Check your mappings, time zone, encoding and line format when coverage looks wrong. Decompress files locally first. Browser inputs are limited to 512 MB. Use standard input for larger exports.

## From a local terminal

1. Get the public path list via **Copy page list for offline use** or the read-only method `sites.log_scope`. Follow `next` as `offset`, append the paths in order and verify the same version across pages. Save the combined result, including `site_url`, `version`, `total` and `paths`, to a local file outside the website's published directory.
2. Run the helper in the Edge Webmaster repository with Node 24. For Combined logs, append `--single-host` after checking the source. Include `--complete` only after confirming a complete UTC day. Inspect the line counts on standard error. Keep the selected source consistent across days.

```sh
node scripts/summarize-logs.mjs --scope scope.json --day 2026-11-01 --format json \
  < access.ndjson > counts.json
```

3. Submit the reviewed **counts** as `aggregate` to `sites.preview_logs({ site_url, aggregate })`. With permission, use `sites.import_logs` with those inputs plus the preview's `revision` and `digest`. One import supplies an entire day's counts. Combine shards locally before counting. An identical retry reuses the existing revision.
4. Use `sites.list_log_days` for history, optionally with a specific `day` to list revisions. Read `sites.log_report` by day and optional revision. The previous day is included only when both adjacent days are marked complete and use the same format. Verify they represent the same source, filters and sampling.
5. Use `sites.refresh({ site_url, sources: ["logs"] })` to join the latest imported day to page evidence and opportunities. Configure a monitor on `server_errors`, `ai_errors` or `age_days`. Refreshing takes a new snapshot of stored counts. It never accesses a log file.

## Interpret the evidence

Counts represent requests including retries, assets and robots. The names match tokens in user-agent headers. They can be spoofed. [OpenAI](https://developers.openai.com/api/docs/bots/), [Anthropic](https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler) and [Perplexity](https://docs.perplexity.ai/guides/bots) describe distinct search, training and user-requested clients. Googlebot and bingbot appear separately. Verify identity with the operator before changing access.

AI referrals count recognized referring hosts. One request can also match a client label. A referral cannot establish a recommendation, distinct visitor or purchase. Compare logs, Cloudflare traffic and analytics side by side. They may cover the same request or different portions of a delivery path. Avoid summing those sources.

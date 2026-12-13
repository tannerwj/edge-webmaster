import { isRecord, OpError, str } from "../util";
import type { Inspection } from "./model";

const label = (value: unknown) => str(value).slice(0, 500);

function seconds(value: unknown) {
  const stamp = str(value);
  const wrapped = /^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/.exec(stamp);
  const time = wrapped ? Number(wrapped[1]) : Date.parse(stamp);
  return Number.isFinite(time) && time > 0 && time < 1e14 ? Math.floor(time / 1000) : null;
}

export function googleCheck(data: unknown, url: string, inspected_at: number): Inspection {
  const result = isRecord(data) && isRecord(data.inspectionResult) ? data.inspectionResult : {};
  const index = result.indexStatusResult;
  if (!isRecord(index)) throw new OpError("Google returned no index status for this URL.");
  const rich = isRecord(result.richResultsResult) ? result.richResultsResult : {};
  return {
    provider: "gsc", url, inspected_at, status: null, last_crawl: seconds(index.lastCrawlTime),
    verdict: label(index.verdict), coverage: label(index.coverageState), fetch: label(index.pageFetchState),
    canonical: str(index.googleCanonical).slice(0, 2048), declared: str(index.userCanonical).slice(0, 2048),
    robots: label(index.robotsTxtState), indexing: label(index.indexingState),
    rich_results: label(rich.verdict), inspection_link: str(result.inspectionResultLink).slice(0, 2048),
  };
}

export function bingCheck(data: unknown, url: string, inspected_at: number): Inspection {
  if (!isRecord(data)) throw new OpError("Bing returned no URL information.");
  const value = Number(data.HttpStatus);
  const status = Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
  const crawl = seconds(data.LastCrawledDate);
  if (!status && !crawl && typeof data.IsPage !== "boolean") throw new OpError("Bing returned no crawl information for this URL.");
  return {
    provider: "bing", url, inspected_at, status, last_crawl: crawl,
    verdict: status ? "HTTP " + status : "Unknown HTTP status", coverage: "Bing URL information only. Index inclusion is unconfirmed.",
    fetch: "", canonical: "", declared: "", robots: "", indexing: "", rich_results: "", inspection_link: "",
  };
}

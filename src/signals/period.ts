import { OpError, str } from "../util";

export const REPORT_DELAY_DAYS = 3;
export const REPORT_ZONE = "America/Los_Angeles";
export const DAY_MS = 86400000;

export function dayOffset(date: string, days: number) {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}

export function dates(days: number, end?: unknown) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: REPORT_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const finalDay = dayOffset(today, -REPORT_DELAY_DAYS);
  const last = end === undefined ? finalDay : str(end);
  if (!/^\d{4}-\d\d-\d\d$/.test(last) || !Number.isFinite(Date.parse(last)) || dayOffset(last, 0) !== last || last > today || last < "2000-01-01")
    throw new OpError("Use a valid end_date in YYYY-MM-DD format up to today.");
  return {
    days,
    current: { start_date: dayOffset(last, 1 - days), end_date: last },
    previous: { start_date: dayOffset(last, 1 - days * 2), end_date: dayOffset(last, -days) },
  };
}

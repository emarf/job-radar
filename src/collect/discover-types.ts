import { htmlToText } from './posting.ts';

// spec 002-more-companies data-model.md "Types in code"
export type SourceName = 'target' | 'hn' | 'jobicy' | 'wwr';

export type SourceResult = {
  at: string; // ISO time of the last daily step that ran this source
  result: 'ok' | 'none' | 'failed' | 'off' | 'missing';
  failedDays: number; // failed daily steps in a row
  retry?: true; // probes got no answer or the deadline cut items: the next run of the day tries again
  tried?: number; // target list: names checked at least once, of `total`
  total?: number;
};

export type SourceItem = {
  source: SourceName;
  id: string; // item id for discovery_seen
  company: string; // cut to 120
  title: string; // role-rule input (B2 table), cut to 120
  location: string; // location-rule input
  remote: boolean | null;
  text: string; // plain text, untrusted
  url: string | null;
  postedAt: Date | null;
};

// spec 002-more-companies B1: htmlToText drops tags, so an ATS link behind other anchor text would be lost.
// Write each href into the text first; T4 atsFromText(item.text) then sees it.
export const linkedText = (html: string): string =>
  htmlToText(
    html.replace(/<a\b[^>]*?\bhref\s*=\s*["']([^"']*)["'][^>]*>/gi, ' $1 '),
  );

// An unparsable date is null, not an Invalid Date that throws at toISOString later.
export const toDate = (s: unknown): Date | null => {
  if (typeof s !== 'string' || !s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
};

export const MAX_NAME = 120;
export const cut = (s: string): string => s.trim().slice(0, MAX_NAME);

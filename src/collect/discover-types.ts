// spec 002-more-companies data-model.md "Types in code"
export type SourceName = 'target' | 'hn' | 'jobicy' | 'wwr';

export type SourceResult = {
  at: string; // ISO time of the last daily step that ran this source
  result: 'ok' | 'none' | 'failed' | 'off' | 'missing';
  failedDays: number; // failed daily steps in a row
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

export const MAX_NAME = 120;
export const cut = (s: string): string => s.trim().slice(0, MAX_NAME);

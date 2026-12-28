import { privateMarker } from '../match/profile.ts';

// Types are local on purpose.
export type DigestPosting = {
  title: string;
  company: string;
  url: string;
  score: number | null;
  publishedAt: Date | null;
  firstSeenAt: Date;
  note?: string; // spec 003-applied-filter B3: from appliedNote
  fitReason?: string | null; // spec 005-experience-fit D20
};
export type Digest = { postings: DigestPosting[]; now: Date };
export type FailingCompany = { name: string; count: number };
export type FailureKind =
  'database' | 'config' | 'scoring' | 'all-fetches-failed' | 'stuck' | 'crash';

const TELEGRAM_LIMIT = 4096;
const FOOTER_MAX = 600; // keeps room for postings (FR-015)
const FIELD_MAX = 120;

// spec 001-apply-early D10: control chars, line breaks, tabs, direction marks → one space; cut to 120.
// Covers C0/C1 controls, U+2028/2029, bidi marks (U+200E/F, U+202A-E, U+2066-9, U+061C).
export const UNSAFE =
  /[\p{Cc}\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c]/gu;
export function cleanField(text: string): string {
  const one = text.replace(UNSAFE, ' ');
  const chars = Array.from(one);
  return chars.length > FIELD_MAX
    ? chars.slice(0, FIELD_MAX - 1).join('') + '…'
    : one;
}

// spec 001-apply-early D10: only http(s) links of at most 2048 chars; the rest shows "no link"
const LINK_MAX = 2048;
function safeUrl(url: string): string | null {
  const u = url.trim();
  return /^https?:\/\//i.test(u) && u.length <= LINK_MAX ? u : null;
}

// all five of & < > " ' in text and in attributes
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

// spec 005-experience-fit D20: a model wrote the reason after it read a stranger's text and the facts, and
// Telegram turns URLs and @name into links, so such a reason is not sent
function fitLine(p: DigestPosting): string {
  const r = p.fitReason;
  if (!r) return '';
  return /:\/\/|www\.|@/i.test(r) || privateMarker(r)
    ? 'fits: reason not shown, see radar show'
    : `fits: ${cleanField(r)}`;
}

const scoreText = (s: number | null) =>
  s === null ? 'no score' : s.toFixed(3);

const ago = (n: number, unit: string) =>
  `${n} ${unit}${n === 1 ? '' : 's'} ago`;

// spec 001-apply-early FR-001: age from published_at, else "first seen"; never negative
export function ageText(p: DigestPosting, now: Date): string {
  const base = p.publishedAt ?? p.firstSeenAt;
  const hours = Math.max(
    0,
    Math.floor((now.getTime() - base.getTime()) / 3_600_000),
  );
  const days = Math.floor(hours / 24);
  const age =
    hours < 1
      ? 'today'
      : days < 1
        ? ago(hours, 'hour')
        : days < 14
          ? ago(days, 'day')
          : days < 60
            ? ago(Math.floor(days / 7), 'week')
            : days < 365
              ? ago(Math.floor(days / 30), 'month')
              : ago(Math.floor(days / 365), 'year');
  return `${p.publishedAt ? 'posted' : 'first seen'} ${age}`;
}

// spec 003-applied-filter B3, FR-010: one note text for every channel; the status is Notion text, so cleaned
export function appliedNote(m: {
  appliedOn: string | null;
  status: string | null;
}): string {
  return `already applied${m.appliedOn ? ` ${m.appliedOn}` : ''}${m.status ? `, ${cleanField(m.status)}` : ''}`;
}

// spec 003-applied-filter D11: fixed text after a failed read; goes before the discovery lines
export function notionFooterNotes(state: {
  notion?: { result: 'ok' | 'failed' };
}): string[] {
  return state.notion?.result === 'failed'
    ? ['Notion failed: applied postings not hidden']
    : [];
}

const plural = (n: number) => `${n} new posting${n === 1 ? '' : 's'}`;

function footerLine(items: string[], shown: number): string {
  const rest = items.length - shown;
  return `Failing: ${items.slice(0, shown).join(', ')}${rest ? `, and ${rest} more companies` : ''}`;
}

// spec 001-apply-early FR-015: most failures first (input order); always names at least one
function footerText(failing: FailingCompany[], notes: string[]): string {
  return [failingLine(failing), ...notes].filter(Boolean).join('\n');
}

// spec 002-more-companies B9, FR-005: fixed text and numbers only, no company or error text
const SOURCE_LABEL = {
  target: 'target list',
  hn: 'HN',
  jobicy: 'Jobicy',
  wwr: 'WWR',
} as const;
export function discoveryNotes(
  d:
    | {
        addedUnshown: number;
        sources: Partial<
          Record<keyof typeof SOURCE_LABEL, { failedDays: number }>
        >;
      }
    | undefined,
): string[] {
  if (!d) return [];
  const notes = (Object.keys(SOURCE_LABEL) as (keyof typeof SOURCE_LABEL)[])
    .filter((s) => (d.sources[s]?.failedDays ?? 0) >= 3)
    .map(
      (s) =>
        `discovery: ${SOURCE_LABEL[s]} failed ${d.sources[s]!.failedDays} days in a row`,
    );
  if (d.addedUnshown > 0)
    notes.push(
      `${d.addedUnshown} ${d.addedUnshown === 1 ? 'company' : 'companies'} added`,
    );
  return notes;
}

function failingLine(failing: FailingCompany[]): string {
  if (failing.length === 0) return '';
  const items = failing.map((f) => `${cleanField(f.name)} (${f.count})`);
  let shown = 1;
  while (
    shown < items.length &&
    footerLine(items, shown + 1).length <= FOOTER_MAX
  )
    shown++;
  return footerLine(items, shown);
}

// spec 004-hourly-summary data-model: local type, the counts come from src/query/summary-counts.ts
export type SummaryInput = {
  since: Date;
  companies: { ok: number; failed: number };
  counts: {
    total: number;
    location: number;
    role: number;
    experience?: number; // spec 005-experience-fit D21
    unclear: number;
    fit: number;
  };
  hidden: number | null; // null = unknown; line left out when null or 0
  unchecked?: number; // spec 005-experience-fit D21: postings a check would take as new
  uncheckedFitting?: number; // of those, with a fitting title
  auto?: { state: string; waiting: number }; // spec 006-auto-check D9: only when the switch is on
  notion: 'ok' | 'failed' | 'off';
  discovery:
    | { kind: 'not-run' }
    | { kind: 'failed' }
    | { kind: 'ok'; added: number; failedSources: string[] };
};

const pad2 = (n: number) => String(n).padStart(2, '0');
const hhmm = (at: Date) => `${pad2(at.getHours())}:${pad2(at.getMinutes())}`;

// spec 004-hourly-summary FR-003: HH:MM on the same local day, else YYYY-MM-DD HH:MM
function startText(since: Date, now: Date): string {
  const sameDay = since.toDateString() === now.toDateString();
  return sameDay
    ? hhmm(since)
    : `${since.getFullYear()}-${pad2(since.getMonth() + 1)}-${pad2(since.getDate())} ${hhmm(since)}`;
}

// spec 004-hourly-summary FR-003, FR-004: fixed words and numbers only
export function summaryLines(s: SummaryInput): string[] {
  const c = s.counts;
  const d = s.discovery;
  return [
    `companies: ${s.companies.ok} ok, ${s.companies.failed} failed`,
    `new postings: ${c.total} (location ${c.location}, role ${c.role}${c.experience ? `, experience ${c.experience}` : ''}, unclear ${c.unclear}, fit ${c.fit})`,
    ...(s.notion === 'ok' && s.hidden !== null && s.hidden > 0
      ? [`fit, hidden as applied: ${s.hidden}`]
      : []),
    ...(s.unchecked === undefined
      ? []
      : [
          `not checked by experience: ${s.unchecked}${s.uncheckedFitting ? ` (${s.uncheckedFitting} with a fitting title)` : ''}`,
        ]),
    ...(s.auto
      ? [
          `automatic check: ${s.auto.state}`,
          `waiting for your answer: ${s.auto.waiting}`,
        ]
      : []),
    `Notion: ${s.notion}`,
    d.kind === 'not-run'
      ? 'discovery today: not run yet'
      : d.kind === 'failed'
        ? 'discovery today: failed'
        : `discovery today: ${d.added} added${d.failedSources.length ? `, failed: ${d.failedSources.join(', ')}` : ''}`,
  ];
}

// spec 004-hourly-summary D8: no footer lines in a summary-only message
export function summaryOnlyText(s: SummaryInput, now: Date): string {
  return [
    `job-radar ${hhmm(now)}: nothing new since ${startText(s.since, now)}`,
    ...summaryLines(s),
  ].join('\n');
}

// spec 001-apply-early D6, B6, FR-007, FR-015
export function telegramText(
  digest: Digest,
  failing: FailingCompany[],
  notes: string[] = [],
  summary?: SummaryInput,
): string {
  const header = `job-radar: ${plural(digest.postings.length)}`;
  const footer = footerText(failing, notes);
  const lines = digest.postings.map((p, i) => {
    const link = safeUrl(p.url);
    const fit = fitLine(p);
    // one array entry, so the cut below drops the posting and its reason together
    return `${i + 1}. ${scoreText(p.score)} · ${cleanField(p.title)} · ${cleanField(p.company)} · ${ageText(p, digest.now)} · ${link ? link.replace(UNSAFE, ' ') : 'no link'}${p.note ? ` · ${cleanField(p.note)}` : ''}${fit && `\n${fit}`}`;
  });
  const build = (n: number) => {
    const parts = [header, ...lines.slice(0, n)];
    if (n < lines.length) parts.push(`and ${lines.length - n} more`);
    if (footer) parts.push(footer);
    // spec 004-hourly-summary D8, FR-007: the summary stays whole; posting lines are cut first
    if (summary)
      parts.push(
        `summary since ${startText(summary.since, digest.now)}`,
        ...summaryLines(summary),
      );
    return parts.join('\n');
  };
  let n = lines.length;
  while (n > 0 && build(n).length > TELEGRAM_LIMIT) n--;
  return build(n);
}

// spec 001-apply-early B5: count and top posting; passed as data, never to a shell
export function notificationText(digest: Digest): {
  title: string;
  body: string;
} {
  const top = digest.postings[0];
  return {
    title: `job-radar: ${plural(digest.postings.length)}`,
    body: top
      ? `${cleanField(top.title)} · ${cleanField(top.company)} · ${scoreText(top.score)}${top.note ? ` · ${cleanField(top.note)}` : ''}`
      : '',
  };
}

// spec 001-apply-early D10, B5: every field escaped; only http(s) hrefs; no script
export function listFileHtml(
  digest: Digest,
  failing: FailingCompany[],
  notes: string[] = [],
): string {
  const rows = digest.postings
    .map((p) => {
      const link = safeUrl(p.url);
      const cell = link
        ? `<a href="${esc(link)}" rel="noopener noreferrer">${esc(cleanField(link))}</a>`
        : 'no link';
      return `<tr><td>${esc(cleanField(p.title))}</td><td>${esc(cleanField(p.company))}</td><td>${scoreText(p.score)}</td><td>${esc(ageText(p, digest.now))}</td><td>${cell}</td><td>${[
        p.note && cleanField(p.note),
        fitLine(p),
      ]
        .filter(Boolean)
        .map((t) => esc(t as string))
        .join('<br>')}</td></tr>`;
    })
    .join('\n');
  const footer = footerText(failing, notes);
  const title = `job-radar: ${plural(digest.postings.length)}`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title></head>
<body><h1>${title}</h1>
<table><tr><th>Title</th><th>Company</th><th>Score</th><th>Age</th><th>Link</th><th>Note</th></tr>
${rows}
</table>
${
  footer
    ? footer
        .split('\n')
        .map((l) => `<p>${esc(l)}</p>`)
        .join('\n')
    : ''
}
</body></html>
`;
}

// spec 001-apply-early D7: fixed texts, no error text
export function failureText(kind: FailureKind, at: Date): string {
  const t = hhmm(at);
  switch (kind) {
    case 'database':
      return `job-radar: the database is not reachable at ${t}. Start it with \`pnpm run db:up\`.`;
    case 'config':
      return `job-radar: companies.yaml or profile.yaml is missing or unusable (${t}). Fix the file.`;
    case 'scoring':
      return `job-radar: embedding or scoring failed (${t}). Run \`pnpm radar match\` by hand to see the error.`;
    case 'all-fetches-failed':
      return `job-radar: every company fetch failed (${t}). Check the network.`;
    case 'stuck':
      return `job-radar: a run has been stuck since ${t}`;
    case 'crash':
      return `job-radar: a run crashed (${t}). See \`radar schedule status\`.`;
  }
}

// spec 001-apply-early FR-014: remove the secret and its URL-encoded form
export function scrubToken(text: string, token: string): string {
  if (!token) return text;
  let out = text;
  for (const form of new Set([token, encodeURIComponent(token)]))
    out = out.replace(
      new RegExp(form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
      '[removed]',
    );
  return out;
}

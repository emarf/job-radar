import { describe, expect, it } from 'vitest';
import {
  ageText,
  appliedNote,
  cleanField,
  discoveryNotes,
  failureText,
  listFileHtml,
  notificationText,
  notionFooterNotes,
  scrubToken,
  summaryLines,
  summaryOnlyText,
  telegramText,
  type Digest,
  type DigestPosting,
  type SummaryInput,
} from './text.ts';

const now = new Date('2026-12-18T12:00:00Z');
const post = (o: Partial<DigestPosting> = {}): DigestPosting => ({
  title: 'Senior Engineer',
  company: 'Acme',
  url: 'https://acme.example/1',
  score: 0.742,
  publishedAt: new Date('2026-12-18T10:00:00Z'),
  firstSeenAt: new Date('2026-12-18T11:00:00Z'),
  ...o,
});
const digest = (postings: DigestPosting[]): Digest => ({ postings, now });

describe('cleanField', () => {
  it('replaces breaks, tabs, controls and U+202E with a space', () => {
    expect(cleanField('a\nb\tc\u0007d\u202Ee')).toBe('a b c d e');
  });

  it('cuts 500 characters to 120 with an ellipsis', () => {
    const out = cleanField('x'.repeat(500));
    expect(Array.from(out)).toHaveLength(120);
    expect(out.endsWith('…')).toBe(true);
  });
});

describe('telegramText', () => {
  it('is plain text: markup stays as it is, one line per posting', () => {
    const t = telegramText(
      digest([post({ title: '<b>Hi</b> *bold*\nline2\u202E' })]),
      null,
    );
    expect(t).toContain('<b>Hi</b> *bold* line2 ');
    expect(t.split('\n')).toHaveLength(2);
    expect(t).not.toContain('\u202E');
  });

  it('matches the contract shape', () => {
    const t = telegramText(
      digest([post(), post({ score: null, publishedAt: null, url: 'x' })]),
      'health: 1 problem. More: radar health',
    );
    expect(t).toBe(
      [
        'job-radar: 2 new postings',
        '1. 0.742 · Senior Engineer · Acme · posted 2 hours ago · https://acme.example/1',
        '2. no score · Senior Engineer · Acme · first seen 1 hour ago · no link',
        'health: 1 problem. More: radar health',
      ].join('\n'),
    );
  });

  it('shows no link for javascript: URLs', () => {
    const t = telegramText(
      digest([post({ url: 'javascript:alert(1)' })]),
      null,
    );
    expect(t).toContain('no link');
    expect(t).not.toContain('javascript');
  });

  it('shows age 0 for a future published_at', () => {
    const t = telegramText(
      digest([post({ publishedAt: new Date('2026-12-19T00:00:00Z') })]),
      null,
    );
    expect(t).toContain('· posted today ·');
  });

  it('80 postings: top ones, "and K more", at most 4096 chars', () => {
    const many = Array.from({ length: 80 }, (_, i) =>
      post({
        title: 'T'.repeat(120) + i,
        company: 'C'.repeat(120),
        url: 'https://e.example/' + 'u'.repeat(100),
      }),
    );
    const t = telegramText(digest(many), 'health: x');
    expect(t.length).toBeLessThanOrEqual(4096);
    expect(t).toMatch(/\nand \d+ more\nhealth: x$/);
    expect(t).toContain('1. 0.742');
  });

  // spec 007-radar-health D7
  it('a long digest loses posting lines, never the health line', () => {
    const health = 'h'.repeat(600);
    const many = Array.from({ length: 80 }, () =>
      post({ title: 'T'.repeat(120) }),
    );
    const t = telegramText(digest(many), health, ['1 company added']);
    expect(t.length).toBeLessThanOrEqual(4096);
    expect(t.endsWith(`\n${health}\n1 company added`)).toBe(true);
  });

  it('shows a link over 120 chars whole, over 2048 as "no link"', () => {
    const ok = 'https://a.example/' + 'p'.repeat(300);
    const t = telegramText(
      digest([post({ url: ok }), post({ url: ok + 'p'.repeat(2000) })]),
      null,
    );
    const [, l1, l2] = t.split('\n');
    expect(l1.endsWith(' · ' + ok)).toBe(true);
    expect(l2.endsWith(' · no link')).toBe(true);
  });

  it('keeps a newline in a URL from starting a new line', () => {
    const t = telegramText(
      digest([post({ url: 'https://a.example/a\nb' })]),
      null,
    );
    expect(t.split('\n')).toHaveLength(2);
  });

  it('worst case (2048-char links, many postings, long health line) fits and K is exact', () => {
    const url = 'https://a.example/' + 'p'.repeat(2048 - 18);
    expect(url).toHaveLength(2048);
    const many = Array.from({ length: 60 }, () => post({ url }));
    const t = telegramText(digest(many), 'h'.repeat(600));
    expect(t.length).toBeLessThanOrEqual(4096);
    const shown = t.split('\n').filter((l) => /^\d+\. /.test(l)).length;
    const k = Number(/\nand (\d+) more\n/.exec(t)![1]);
    expect(k).toBe(60 - shown);
    expect(k).toBeGreaterThan(0);
  });

  it('holds only FR-007 fields (SC-005)', () => {
    const t = telegramText(digest([post()]), null);
    expect(t.split('\n')[1]).toMatch(
      /^1\. [\d.]+ · [^·]+ · [^·]+ · posted \d+ hours ago · \S+$/,
    );
  });
});

// spec 001-apply-early FR-001 (2026-12-23)
describe('ageText', () => {
  const MIN = 60_000;
  const DAY = 1440 * MIN;
  const before = (ms: number) => new Date(now.getTime() - ms);

  it.each([
    [-DAY, 'today'],
    [59 * MIN, 'today'],
    [60 * MIN, '1 hour ago'],
    [23 * 60 * MIN, '23 hours ago'],
    [DAY, '1 day ago'],
    [3 * DAY, '3 days ago'],
    [13 * DAY, '13 days ago'],
    [14 * DAY, '2 weeks ago'],
    [35 * DAY, '5 weeks ago'],
    [60 * DAY, '2 months ago'],
    [180 * DAY, '6 months ago'],
    [181 * DAY, '6 months ago'],
    [364 * DAY, '12 months ago'],
    [365 * DAY, '1 year ago'],
    [1049 * DAY, '2 years ago'],
  ])('%i ms old reads "%s"', (ms, words) => {
    expect(ageText(post({ publishedAt: before(ms) }), now)).toBe(
      `posted ${words}`,
    );
  });

  it('without a publish date: "first seen"', () => {
    const p = post({ publishedAt: null, firstSeenAt: before(400 * DAY) });
    expect(ageText(p, now)).toBe('first seen 1 year ago');
  });
});

describe('notificationText', () => {
  it('has count and the top posting, cleaned', () => {
    const n = notificationText(digest([post({ title: 'A\nB' }), post()]));
    expect(n.title).toBe('job-radar: 2 new postings');
    expect(n.body).toBe('A B · Acme · 0.742');
  });
});

describe('listFileHtml', () => {
  it('shows the age in its cell', () => {
    const publishedAt = new Date('2026-12-13T12:00:00Z');
    const h = listFileHtml(digest([post({ publishedAt })]), null);
    expect(h).toContain('<td>posted 5 days ago</td>');
  });

  it('escapes fields, keeps only http(s) links, has no script', () => {
    const h = listFileHtml(
      digest([
        post({
          title: '<script>alert(1)</script>',
          company: '"><img src=x onerror=1>',
        }),
        post({ url: 'javascript:alert(1)' }),
        post({ url: 'https://a.example/?q="x"&y=1' }),
      ]),
      null,
    );
    expect(h).not.toContain('<script');
    expect(h).not.toContain('<img');
    expect(h).not.toContain('javascript:');
    expect(h).toContain('&lt;script&gt;');
    expect(h).toContain('href="https://a.example/?q=&quot;x&quot;&amp;y=1"');
    expect(h.match(/<tr><td>/g)).toHaveLength(3);
  });

  it('keeps the href whole, cuts only the label, escapes all five characters', () => {
    const url = 'https://a.example/' + 'p'.repeat(200) + "?a='1'&b=<2>";
    const h = listFileHtml(digest([post({ url, title: `O'Neil "x"` })]), null);
    expect(h).toContain(
      `href="${url.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;')}"`,
    );
    expect(h).toContain('…</a>');
    expect(h).toContain('O&#39;Neil &quot;x&quot;');
  });
});

describe('failureText', () => {
  it('has a text with the time for all 6 kinds', () => {
    const at = new Date(2026, 11, 18, 9, 5);
    const kinds = [
      'database',
      'config',
      'scoring',
      'all-fetches-failed',
      'stuck',
      'crash',
    ] as const;
    const texts = kinds.map((k) => failureText(k, at));
    for (const t of texts) expect(t).toMatch(/^job-radar: .*09:05/);
    expect(new Set(texts).size).toBe(6);
  });

  it('uses the fixed texts', () => {
    const at = new Date(2026, 11, 18, 9, 5);
    expect(failureText('database', at)).toBe(
      'job-radar: the database is not reachable at 09:05. Start it with `pnpm run db:up`.',
    );
    expect(failureText('stuck', at)).toBe(
      'job-radar: a run has been stuck since 09:05',
    );
  });
});

describe('scrubToken', () => {
  const secret = '123456:ABC-def/ghi+jkl';

  it('removes the secret and its URL-encoded form, also in a URL', () => {
    const text = `fetch failed: https://api.telegram.org/bot${secret}/sendMessage and ${encodeURIComponent(secret)}`;
    const out = scrubToken(text, secret);
    expect(out).not.toContain(secret);
    expect(out).not.toContain(encodeURIComponent(secret));
  });

  it('removes the URL-encoded form with lowercase hex', () => {
    const enc = encodeURIComponent(secret).replace(/%[0-9A-F]{2}/g, (m) =>
      m.toLowerCase(),
    );
    expect(enc).toContain('%3a');
    expect(scrubToken(`x ${enc} y`, secret)).toBe('x [removed] y');
  });

  it('leaves text alone for an empty secret', () => {
    expect(scrubToken('abc', '')).toBe('abc');
  });
});

describe('discoveryNotes and the footer notes (spec 002-more-companies B9, FR-005)', () => {
  const src = (n: number) => ({ failedDays: n });
  it('shows the failing sources from 3 days, then the added line', () => {
    expect(
      discoveryNotes({
        addedUnshown: 1,
        sources: { hn: src(3), wwr: src(2), target: src(5) },
      }),
    ).toEqual([
      'discovery: target list failed 5 days in a row',
      'discovery: HN failed 3 days in a row',
      '1 company added',
    ]);
    expect(discoveryNotes({ addedUnshown: 3, sources: {} })).toEqual([
      '3 companies added',
    ]);
    expect(discoveryNotes(undefined)).toEqual([]);
  });
  it('puts the notes after the health line, in telegram and html', () => {
    const digest = {
      now: new Date(),
      postings: [
        {
          title: 'T',
          company: 'C',
          url: 'https://example.com/a',
          score: 0.5,
          publishedAt: null,
          firstSeenAt: new Date(),
        },
      ],
    };
    const health = 'health: <b>';
    expect(telegramText(digest, health, ['2 companies added'])).toMatch(
      /health: <b>\n2 companies added$/,
    );
    expect(listFileHtml(digest, health, ['2 companies added'])).toContain(
      '<p>health: &lt;b&gt;</p>\n<p>2 companies added</p>',
    );
  });
});

describe('applied note (spec 003-applied-filter B3, D11, FR-010)', () => {
  it('has four forms and cleans the status', () => {
    expect(appliedNote({ appliedOn: '2026-11-14', status: 'Rejected' })).toBe(
      'already applied 2026-11-14, Rejected',
    );
    expect(appliedNote({ appliedOn: null, status: 'Rejected' })).toBe(
      'already applied, Rejected',
    );
    expect(appliedNote({ appliedOn: '2026-11-14', status: null })).toBe(
      'already applied 2026-11-14',
    );
    expect(appliedNote({ appliedOn: null, status: null })).toBe(
      'already applied',
    );
    expect(appliedNote({ appliedOn: null, status: 'A\n\tB\u202eC' })).toBe(
      'already applied, A  B C',
    );
    expect(
      appliedNote({ appliedOn: null, status: 'x'.repeat(300) }).length,
    ).toBe('already applied, '.length + 120);
  });
  const noted = post({ note: 'already applied 2026-11-14, Rejected' });
  it('ends the telegram line, the notification body and the html row', () => {
    expect(telegramText(digest([noted]), null)).toContain(
      'https://acme.example/1 · already applied 2026-11-14, Rejected',
    );
    expect(telegramText(digest([post()]), null)).toMatch(
      /1\.[^\n]*example\/1$/m,
    );
    expect(notificationText(digest([noted])).body).toBe(
      'Senior Engineer · Acme · 0.742 · already applied 2026-11-14, Rejected',
    );
    const h = listFileHtml(digest([post({ note: '<b>&' }), post()]), null);
    expect(h).toContain('<th>Note</th>');
    expect(h).toContain('<td>&lt;b&gt;&amp;</td></tr>');
    expect(h).toContain('<td></td></tr>');
  });
  it('60 noted postings stay inside 4096 characters with "and K more"', () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      post({ title: `Job ${i}`, note: 'already applied 2026-11-14, Rejected' }),
    );
    const t = telegramText(digest(many), null);
    expect(t.length).toBeLessThanOrEqual(4096);
    expect(t).toMatch(/and \d+ more/);
  });
  it('footer line after a failed read only, between health and discovery', () => {
    const failed = {
      at: 'x',
      result: 'failed' as const,
      lastOkAt: null,
      rows: null,
    };
    expect(notionFooterNotes({ notion: failed })).toEqual([
      'Notion failed: applied postings not hidden',
    ]);
    expect(notionFooterNotes({})).toEqual([]);
    expect(notionFooterNotes({ notion: { ...failed, result: 'ok' } })).toEqual(
      [],
    );
    const notes = [
      ...notionFooterNotes({ notion: failed }),
      ...discoveryNotes({ addedUnshown: 1, sources: {} }),
    ];
    expect(telegramText(digest([post()]), 'health: x', notes)).toMatch(
      /health: x\nNotion failed: applied postings not hidden\n1 company added$/,
    );
  });
});

// spec 004-hourly-summary D8, FR-003, FR-004, FR-007
const sum = (o: Partial<SummaryInput> = {}): SummaryInput => ({
  since: new Date(2026, 11, 21, 13, 0),
  companies: { ok: 118, failed: 2 },
  counts: {
    total: 9,
    location: 4,
    role: 3,
    experience: 0,
    unclear: 1,
    fit: 1,
  },
  unchecked: 14,
  hidden: 1,
  notion: 'ok',
  discovery: { kind: 'ok', added: 2, failedSources: [] },
  ...o,
});
const at = new Date(2026, 11, 21, 14, 0);

describe('summaryOnlyText', () => {
  it('story 1 scenario 1: exact text', () => {
    expect(summaryOnlyText(sum(), at)).toBe(
      [
        'job-radar 14:00: nothing new since 13:00',
        'companies: 118 ok, 2 failed',
        'new postings: 9 (location 4, role 3, unclear 1, fit 1)',
        'fit, hidden as applied: 1',
        'not checked by experience: 14',
        'Notion: ok',
        'discovery today: 2 added',
      ].join('\n'),
    );
  });

  // spec 007-radar-health D7
  it('the health line is the second line', () => {
    const lines = summaryOnlyText(sum(), at, 'health: x').split('\n');
    expect(lines[1]).toBe('health: x');
    expect(lines.toSpliced(1, 1).join('\n')).toBe(summaryOnlyText(sum(), at));
  });

  it('scenario 2: zero postings, no hidden line', () => {
    const out = summaryOnlyText(
      sum({
        counts: {
          total: 0,
          location: 0,
          role: 0,
          experience: 0,
          unclear: 0,
          fit: 0,
        },
        hidden: 0,
      }),
      at,
    );
    expect(out).toContain('new postings: 0 (location 0, role 0');
    expect(out).not.toContain('hidden');
  });

  it('hidden line stays out when Notion is off or failed, or hidden is null', () => {
    for (const s of [
      sum({ notion: 'off', hidden: 3 }),
      sum({ notion: 'failed', hidden: 3 }),
      sum({ hidden: null }),
    ])
      expect(summaryOnlyText(s, at)).not.toContain('hidden');
    expect(summaryOnlyText(sum({ notion: 'off', hidden: null }), at)).toContain(
      'Notion: off',
    );
  });

  it('earlier day: start shows the date', () => {
    expect(
      summaryOnlyText(sum({ since: new Date(2026, 11, 20, 22, 40) }), at),
    ).toMatch(/^job-radar 14:00: nothing new since 2026-12-20 22:40\n/);
  });

  it('discovery words', () => {
    const d = (discovery: SummaryInput['discovery']) =>
      summaryLines(sum({ discovery })).at(-1);
    expect(d({ kind: 'not-run' })).toBe('discovery today: not run yet');
    expect(d({ kind: 'failed' })).toBe('discovery today: failed');
    expect(
      d({ kind: 'ok', added: 0, failedSources: ['target list', 'HN'] }),
    ).toBe('discovery today: 0 added, failed: target list, HN');
  });

  it('every line is one of the FR-003 lines', () => {
    const allowed = [
      /^companies: \d+ ok, \d+ failed$/,
      /^new postings: \d+ \(location \d+, role \d+, unclear \d+, fit \d+\)$/,
      /^fit, hidden as applied: \d+$/,
      /^not checked by experience: \d+$/,
      /^Notion: (ok|failed|off)$/,
      /^discovery today: (not run yet|\d+ added(, failed: .+)?|failed)$/,
      /^job-radar \d\d:\d\d: nothing new since (\d{4}-\d\d-\d\d )?\d\d:\d\d$/,
    ];
    for (const line of summaryOnlyText(sum(), at).split('\n'))
      expect(
        allowed.some((r) => r.test(line)),
        line,
      ).toBe(true);
  });
});

// spec 006-auto-check D9
describe('summary lines of the automatic check', () => {
  it('puts both lines after "not checked by experience", also with 0 waiting', () => {
    const lines = summaryLines(
      sum({ auto: { state: 'ok, 3 of 30 calls today', waiting: 0 } }),
    );
    const i = lines.indexOf('not checked by experience: 14');
    expect(lines.slice(i + 1, i + 3)).toEqual([
      'automatic check: ok, 3 of 30 calls today',
      'waiting for your answer: 0',
    ]);
  });
});

describe('telegramText with a summary', () => {
  it('summary follows the footer after "summary since"', () => {
    const out = telegramText(
      digest([post()]),
      'health: x',
      [],
      sum({
        since: new Date(now.getFullYear(), now.getMonth(), now.getDate()),
      }), // local midnight: same local day as the digest in every time zone
    );
    expect(out).toMatch(
      /health: x\nsummary since \d\d:\d\d\ncompanies: 118 ok, 2 failed\n/,
    );
    expect(out.endsWith('discovery today: 2 added')).toBe(true);
  });

  it('60 long lines: inside 4096, summary whole, posting lines cut', () => {
    const posts = Array.from({ length: 60 }, (_, i) =>
      post({
        title: 'T'.repeat(200) + i,
        url: 'https://x.example/' + 'a'.repeat(300),
      }),
    );
    const out = telegramText(digest(posts), null, [], sum());
    expect(out.length).toBeLessThanOrEqual(4096);
    expect(out).toMatch(/\nand \d+ more\n/);
    expect(out.endsWith(summaryLines(sum()).join('\n'))).toBe(true);
  });

  it('without a summary the text is the old one', () => {
    expect(telegramText(digest([post()]), null, [])).toBe(
      telegramText(digest([post()]), null, [], undefined),
    );
    expect(telegramText(digest([post()]), null)).not.toContain('summary since');
  });
});

// spec 005-experience-fit D20, FR-008
describe('the reason line', () => {
  const reason = 'React + TypeScript, senior; you have 5 years React';
  const fit = post({ fitReason: reason });

  it('goes under the posting line, after the applied note', () => {
    const lines = telegramText(
      digest([post({ fitReason: reason, note: 'already applied' })]),
      null,
    ).split('\n');
    expect(lines[1]).toMatch(/^1\. .*already applied$/);
    expect(lines[2]).toBe(`fits: ${reason}`);
  });

  it('is absent without a reason', () => {
    expect(
      telegramText(digest([post({ fitReason: null })]), null),
    ).not.toContain('fits:');
  });

  it.each([
    'see https://evil.example',
    'see WWW.evil.example',
    'ask @someone',
    'the salary matches',
  ])('is not sent for "%s"', (bad) => {
    const d = digest([post({ fitReason: bad })]);
    for (const out of [telegramText(d, null), listFileHtml(d, null)]) {
      expect(out).toContain('fits: reason not shown, see radar show');
      expect(out).not.toContain(bad);
    }
  });

  it('is cleaned to one line of at most 120 characters', () => {
    const out = telegramText(
      digest([post({ fitReason: 'a\nb' + 'x'.repeat(200) })]),
      null,
    );
    const line = out.split('\n').at(-1)!;
    expect(line.startsWith('fits: a b')).toBe(true);
    expect(Array.from(line)).toHaveLength('fits: '.length + 120);
  });

  it('is cut together with its posting line in a long digest', () => {
    const many = Array.from({ length: 80 }, () => fit);
    const out = telegramText(digest(many), null);
    expect(out.length).toBeLessThanOrEqual(4096);
    const shown = out.split('\n').filter((l) => /^\d+\. /.test(l)).length;
    expect(out.split('\n').filter((l) => l.startsWith('fits:'))).toHaveLength(
      shown,
    );
    expect(out).toContain(`and ${80 - shown} more`);
  });

  it('is in the Note column of the list file, escaped', () => {
    const html = listFileHtml(
      digest([post({ fitReason: '<b>React</b>', note: 'already applied' })]),
      null,
    );
    expect(html).toContain(
      '<td>already applied<br>fits: &lt;b&gt;React&lt;/b&gt;</td>',
    );
  });
});

// spec 005-experience-fit D21
describe('experience in the summary', () => {
  it('story 3 scenario 4: the rejected part, only when above 0', () => {
    const counts = {
      total: 9,
      location: 4,
      role: 2,
      experience: 1,
      unclear: 1,
      fit: 1,
    };
    expect(summaryLines(sum({ counts }))).toContain(
      'new postings: 9 (location 4, role 2, experience 1, unclear 1, fit 1)',
    );
    expect(summaryLines(sum()).join('\n')).not.toContain('experience 0');
  });

  it('adds the fitting titles in brackets, not when 0', () => {
    expect(summaryLines(sum({ unchecked: 12, uncheckedFitting: 3 }))).toContain(
      'not checked by experience: 12 (3 with a fitting title)',
    );
    expect(summaryLines(sum({ unchecked: 12, uncheckedFitting: 0 }))).toContain(
      'not checked by experience: 12',
    );
  });

  it('story 3 scenario 2: the unchecked line shows at 0, before Notion', () => {
    const lines = summaryLines(sum({ unchecked: 0, hidden: null }));
    expect(lines.indexOf('not checked by experience: 0')).toBe(
      lines.indexOf('Notion: ok') - 1,
    );
  });
});

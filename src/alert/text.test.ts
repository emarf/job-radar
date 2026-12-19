import { describe, expect, it } from 'vitest';
import {
  appliedNote,
  cleanField,
  discoveryNotes,
  failureText,
  listFileHtml,
  notificationText,
  notionFooterNotes,
  scrubToken,
  telegramText,
  type Digest,
  type DigestPosting,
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
      [],
    );
    expect(t).toContain('<b>Hi</b> *bold* line2 ');
    expect(t.split('\n')).toHaveLength(2);
    expect(t).not.toContain('\u202E');
  });

  it('matches the contract shape', () => {
    const t = telegramText(
      digest([post(), post({ score: null, publishedAt: null, url: 'x' })]),
      [
        { name: 'Acme', count: 3 },
        { name: 'Beta', count: 5 },
      ],
    );
    expect(t).toBe(
      [
        'job-radar: 2 new postings',
        '1. 0.742 · Senior Engineer · Acme · 2h · https://acme.example/1',
        '2. no score · Senior Engineer · Acme · first seen 1h · no link',
        'Failing: Acme (3), Beta (5)',
      ].join('\n'),
    );
  });

  it('shows no link for javascript: URLs', () => {
    const t = telegramText(digest([post({ url: 'javascript:alert(1)' })]), []);
    expect(t).toContain('no link');
    expect(t).not.toContain('javascript');
  });

  it('shows age 0 for a future published_at', () => {
    const t = telegramText(
      digest([post({ publishedAt: new Date('2026-12-19T00:00:00Z') })]),
      [],
    );
    expect(t).toContain('· 0m ·');
  });

  it('80 postings: top ones, "and K more", at most 4096 chars', () => {
    const many = Array.from({ length: 80 }, (_, i) =>
      post({
        title: 'T'.repeat(120) + i,
        company: 'C'.repeat(120),
        url: 'https://e.example/' + 'u'.repeat(100),
      }),
    );
    const t = telegramText(digest(many), [{ name: 'Acme', count: 3 }]);
    expect(t.length).toBeLessThanOrEqual(4096);
    expect(t).toMatch(/\nand \d+ more\nFailing: Acme \(3\)$/);
    expect(t).toContain('1. 0.742');
  });

  it('a long footer ends with "and N more companies" and still fits', () => {
    const failing = Array.from({ length: 200 }, (_, i) => ({
      name: 'Company' + i,
      count: 300 - i,
    }));
    const many = Array.from({ length: 80 }, () =>
      post({ title: 'T'.repeat(120) }),
    );
    const t = telegramText(digest(many), failing);
    expect(t.length).toBeLessThanOrEqual(4096);
    expect(t).toMatch(/Failing: Company0 \(300\).*, and \d+ more companies$/);
  });

  it('shows a link over 120 chars whole, over 2048 as "no link"', () => {
    const ok = 'https://a.example/' + 'p'.repeat(300);
    const t = telegramText(
      digest([post({ url: ok }), post({ url: ok + 'p'.repeat(2000) })]),
      [],
    );
    const [, l1, l2] = t.split('\n');
    expect(l1.endsWith(' · ' + ok)).toBe(true);
    expect(l2.endsWith(' · no link')).toBe(true);
  });

  it('keeps a newline in a URL from starting a new line', () => {
    const t = telegramText(
      digest([post({ url: 'https://a.example/a\nb' })]),
      [],
    );
    expect(t.split('\n')).toHaveLength(2);
  });

  it('worst case (2048-char links, many postings, long footer) fits and K is exact', () => {
    const url = 'https://a.example/' + 'p'.repeat(2048 - 18);
    expect(url).toHaveLength(2048);
    const many = Array.from({ length: 60 }, () => post({ url }));
    const failing = Array.from({ length: 200 }, (_, i) => ({
      name: 'Company' + i,
      count: 1,
    }));
    const t = telegramText(digest(many), failing);
    expect(t.length).toBeLessThanOrEqual(4096);
    const shown = t.split('\n').filter((l) => /^\d+\. /.test(l)).length;
    const k = Number(/\nand (\d+) more\n/.exec(t)![1]);
    expect(k).toBe(60 - shown);
    expect(k).toBeGreaterThan(0);
  });

  it('holds only FR-007 fields (SC-005)', () => {
    const t = telegramText(digest([post()]), []);
    expect(t.split('\n')[1]).toMatch(
      /^1\. [\d.]+ · [^·]+ · [^·]+ · \S+ · \S+$/,
    );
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
      [],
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
    const h = listFileHtml(digest([post({ url, title: `O'Neil "x"` })]), []);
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
  it('puts the notes after the failing line, in telegram and html', () => {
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
    const failing = [{ name: 'Beta', count: 3 }];
    expect(telegramText(digest, failing, ['2 companies added'])).toMatch(
      /Failing: Beta \(3\)\n2 companies added$/,
    );
    expect(listFileHtml(digest, [], ['2 companies added'])).toContain(
      '<p>2 companies added</p>',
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
    expect(telegramText(digest([noted]), [])).toContain(
      'https://acme.example/1 · already applied 2026-11-14, Rejected',
    );
    expect(telegramText(digest([post()]), [])).toMatch(/1\.[^\n]*example\/1$/m);
    expect(notificationText(digest([noted])).body).toBe(
      'Senior Engineer · Acme · 0.742 · already applied 2026-11-14, Rejected',
    );
    const h = listFileHtml(digest([post({ note: '<b>&' }), post()]), []);
    expect(h).toContain('<th>Note</th>');
    expect(h).toContain('<td>&lt;b&gt;&amp;</td></tr>');
    expect(h).toContain('<td></td></tr>');
  });
  it('60 noted postings stay inside 4096 characters with "and K more"', () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      post({ title: `Job ${i}`, note: 'already applied 2026-11-14, Rejected' }),
    );
    const t = telegramText(digest(many), []);
    expect(t.length).toBeLessThanOrEqual(4096);
    expect(t).toMatch(/and \d+ more/);
  });
  it('footer line after a failed read only, between failing and discovery', () => {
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
    expect(
      telegramText(digest([post()]), [{ name: 'Beta', count: 3 }], notes),
    ).toMatch(
      /Failing: Beta \(3\)\nNotion failed: applied postings not hidden\n1 company added$/,
    );
  });
});

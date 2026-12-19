import { describe, expect, it } from 'vitest';
import type { AppliedPosting, AppliedRow } from './applied-types.ts';
import {
  matchApplied,
  normalizeCompany,
  normalizeTitle,
  parsePostingUrl,
} from './applied-match.ts';

describe('parsePostingUrl (spec 003-applied-filter FR-008)', () => {
  const U = '0a1b2c3d-1111-2222-3333-444455556666';
  it.each([
    ['https://boards.greenhouse.io/acme/jobs/123', 'greenhouse', 'acme', '123'],
    [
      'https://job-boards.greenhouse.io/acme/jobs/123',
      'greenhouse',
      'acme',
      '123',
    ],
    [`https://jobs.lever.co/acme/${U}`, 'lever', 'acme', U],
    [`https://jobs.ashbyhq.com/acme/${U}`, 'ashby', 'acme', U],
    [
      'https://apply.workable.com/acme/j/ABC123DEF4',
      'workable',
      'acme',
      'abc123def4',
    ],
    [
      'https://jobs.smartrecruiters.com/Acme/743999-senior-dev',
      'smartrecruiters',
      'acme',
      '743999',
    ],
    [
      'https://jobs.smartrecruiters.com/acme/743999',
      'smartrecruiters',
      'acme',
      '743999',
    ],
    ['https://acme.jobs.personio.de/job/42', 'personio', 'acme', '42'],
    ['https://acme.bamboohr.com/careers/17', 'bamboohr', 'acme', '17'],
    ['https://acme.bamboohr.com/jobs/view.php?id=17', 'bamboohr', 'acme', '17'],
  ])('%s', (url, ats, board, jobId) => {
    expect(parsePostingUrl(url)).toEqual({ ats, board, jobId });
  });
  it('ignores query, fragment, trailing slash, /application and /apply', () => {
    const want = { ats: 'greenhouse', board: 'acme', jobId: '123' };
    for (const tail of [
      '?gh_src=x',
      '#a',
      '/',
      '/application',
      '/apply',
      '/apply/?x=1',
    ])
      expect(
        parsePostingUrl(`https://boards.greenhouse.io/acme/jobs/123${tail}`),
      ).toEqual(want);
  });
  it('ignores case in fixed path segments and the suffix (R8)', () => {
    for (const [url, want] of [
      [
        'https://boards.greenhouse.io/acme/Jobs/123/Application',
        { ats: 'greenhouse', board: 'acme', jobId: '123' },
      ],
      [
        'https://acme.jobs.personio.de/Job/42/APPLY',
        { ats: 'personio', board: 'acme', jobId: '42' },
      ],
      [
        'https://acme.bamboohr.com/Careers/17',
        { ats: 'bamboohr', board: 'acme', jobId: '17' },
      ],
      [
        'https://apply.workable.com/acme/J/ABC123DEF4',
        { ats: 'workable', board: 'acme', jobId: 'abc123def4' },
      ],
    ] as const)
      expect(parsePostingUrl(url)).toEqual(want);
  });
  it('rejects http, a longer host and unknown paths', () => {
    expect(
      parsePostingUrl('http://boards.greenhouse.io/acme/jobs/123'),
    ).toBeNull();
    expect(
      parsePostingUrl(`https://jobs.ashbyhq.com.example.net/acme/${U}`),
    ).toBeNull();
    expect(parsePostingUrl('https://boards.greenhouse.io/acme')).toBeNull();
    expect(parsePostingUrl('not a url')).toBeNull();
    expect(parsePostingUrl('')).toBeNull();
  });
  it('gives null for ATS without an id in the URL (D7)', () => {
    for (const u of [
      'https://acme.recruitee.com/o/senior-dev',
      'https://acme.teamtailor.com/jobs/123-senior-dev',
      'https://acme.traffit.com/public/an/abc123',
      'https://www.linkedin.com/jobs/view/123',
      'https://apply.workable.com/j/ABC123DEF4',
    ])
      expect(parsePostingUrl(u)).toBeNull();
  });
});

describe('normalizers (B7, FR-009)', () => {
  it('company', () => {
    for (const c of [
      'Acme Inc.',
      'Acme, Inc',
      'ACME GmbH',
      'Acme S.A.',
      ' acme ',
    ])
      expect(normalizeCompany(c)).toBe('acme');
    expect(normalizeCompany('Acme Labs')).toBe('acme labs');
  });
  it('title', () => {
    const a = normalizeTitle('Senior Frontend Engineer');
    expect(normalizeTitle('Frontend Engineer II')).toBe(a);
    expect(normalizeTitle('Staff Frontend Engineer')).toBe(a);
    expect(a).toBe('frontend engineer');
    expect(normalizeTitle('Frontend Engineer (React)')).not.toBe(a);
    expect(normalizeTitle('Lead Front-end / Engineer III')).toBe(
      'front end engineer',
    );
  });
});

const row = (o: Partial<AppliedRow> = {}): AppliedRow => ({
  company: 'Acme',
  role: 'Frontend Engineer',
  postingUrl: '',
  status: 'In progress',
  appliedOn: '2026-10-01',
  ...o,
});
const posting = (o: Partial<AppliedPosting> = {}): AppliedPosting => ({
  company: 'Acme',
  title: 'Frontend Engineer',
  ats: 'greenhouse',
  board: 'acme',
  atsJobId: '123',
  ...o,
});
const GH = 'https://boards.greenhouse.io/acme/jobs/123';

describe('matchApplied', () => {
  it('hides on a URL match with In progress (trim, case fold)', () => {
    expect(
      matchApplied(posting(), [
        row({ postingUrl: GH, status: ' in PROGRESS ' }),
      ]),
    ).toEqual({ kind: 'hide' });
  });
  it('notes on a URL match with another status', () => {
    expect(
      matchApplied(posting(), [
        row({ postingUrl: GH, status: 'Rejected', appliedOn: '2026-11-14' }),
      ]),
    ).toEqual({ kind: 'note', status: 'Rejected', appliedOn: '2026-11-14' });
  });
  it('matches a row without URL by company and title (D7)', () => {
    expect(
      matchApplied(posting(), [
        row({ company: 'ACME Inc.', role: 'Senior Frontend Engineer' }),
      ]),
    ).toEqual({
      kind: 'hide',
    });
  });
  it('matches a row with an unusable URL by company and title (D7)', () => {
    expect(
      matchApplied(posting(), [
        row({ postingUrl: 'https://acme.recruitee.com/o/x' }),
      ]),
    ).toEqual({ kind: 'hide' });
  });
  it('a row with a usable URL matches by URL only (D4)', () => {
    const r = row({ postingUrl: 'https://boards.greenhouse.io/acme/jobs/999' });
    expect(matchApplied(posting(), [r])).toEqual({ kind: 'none' });
  });
  it.each([
    ['greenhouse', 'https://boards.greenhouse.io/other/jobs/123', '123'],
    ['personio', 'https://other.jobs.personio.de/job/42', '42'],
  ])(
    'same job id on another %s board does not match',
    (ats, postingUrl, atsJobId) => {
      const r = row({ postingUrl });
      expect(matchApplied(posting({ ats, atsJobId }), [r])).toEqual({
        kind: 'none',
      });
      expect(
        matchApplied(posting({ ats, atsJobId, board: 'other' }), [r]),
      ).toEqual({ kind: 'hide' });
    },
  );
  it('same job id on another ATS does not match', () => {
    expect(
      matchApplied(posting({ ats: 'lever' }), [row({ postingUrl: GH })]),
    ).toEqual({ kind: 'none' });
  });
  it('other company or title: none (B4); empty fields match nothing', () => {
    expect(matchApplied(posting({ company: 'Acme Labs' }), [row()])).toEqual({
      kind: 'none',
    });
    expect(
      matchApplied(posting({ title: 'Backend Engineer' }), [row()]),
    ).toEqual({ kind: 'none' });
    expect(
      matchApplied(posting({ title: 'Senior' }), [row({ role: 'Senior' })]),
    ).toEqual({ kind: 'none' });
    expect(
      matchApplied(posting({ company: '' }), [row({ company: '' })]),
    ).toEqual({ kind: 'none' });
    expect(matchApplied(posting(), [row({ role: '' })])).toEqual({
      kind: 'none',
    });
  });
  it('no rows: none', () => {
    expect(matchApplied(posting(), [])).toEqual({ kind: 'none' });
  });
  it('In progress wins over a newer row (D8)', () => {
    const rows = [
      row({ status: 'Rejected', appliedOn: '2026-12-01' }),
      row({ status: 'In progress', appliedOn: '2026-10-01' }),
    ];
    expect(matchApplied(posting(), rows)).toEqual({ kind: 'hide' });
  });
  it('else the latest date, no date last, then the first row (D8)', () => {
    const a = row({ status: 'Rejected', appliedOn: '2026-09-01' });
    const b = row({ status: 'Withdrawn', appliedOn: '2026-11-20' });
    const c = row({ status: 'Ghosted', appliedOn: null });
    expect(matchApplied(posting(), [a, c, b])).toEqual({
      kind: 'note',
      status: 'Withdrawn',
      appliedOn: '2026-11-20',
    });
    expect(matchApplied(posting(), [c, a])).toEqual({
      kind: 'note',
      status: 'Rejected',
      appliedOn: '2026-09-01',
    });
    expect(
      matchApplied(posting(), [
        c,
        row({ status: 'No reply', appliedOn: null }),
      ]),
    ).toEqual({
      kind: 'note',
      status: 'Ghosted',
      appliedOn: null,
    });
  });
  it('empty or unknown status gives a note (D9)', () => {
    expect(
      matchApplied(posting(), [row({ status: null, appliedOn: '2026-12-15' })]),
    ).toEqual({
      kind: 'note',
      status: null,
      appliedOn: '2026-12-15',
    });
    expect(matchApplied(posting(), [row({ status: 'Ghosted' })])).toMatchObject(
      { kind: 'note', status: 'Ghosted' },
    );
  });
  it('a URL row and a name row both count', () => {
    const rows = [
      row({ postingUrl: GH, status: 'Rejected' }),
      row({ status: 'In progress' }),
    ];
    expect(matchApplied(posting(), rows)).toEqual({ kind: 'hide' });
  });
});

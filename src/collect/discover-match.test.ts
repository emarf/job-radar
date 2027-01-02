import { describe, expect, it } from 'vitest';
import { atsFromText, matchBoard, passesRules } from './discover-match.ts';

describe('atsFromText', () => {
  it.each([
    ['https://boards.greenhouse.io/acme/jobs/1', 'greenhouse', 'acme'],
    ['https://job-boards.greenhouse.io/acme', 'greenhouse', 'acme'],
    ['https://jobs.lever.co/acme/abc', 'lever', 'acme'],
    ['https://jobs.ashbyhq.com/Acme', 'ashby', 'acme'],
    ['https://acme.recruitee.com/o/x', 'recruitee', 'acme'],
    ['https://apply.workable.com/acme/j/1', 'workable', 'acme'],
    ['https://jobs.smartrecruiters.com/Acme/1', 'smartrecruiters', 'acme'],
    ['https://acme.jobs.personio.de/job/1', 'personio', 'acme'],
    ['https://acme.teamtailor.com/jobs', 'teamtailor', 'acme.teamtailor.com'],
    ['https://acme.bamboohr.com/careers', 'bamboohr', 'acme'],
    ['https://acme.traffit.com/', 'traffit', 'acme'],
  ])('%s', (link, ats, board) => {
    expect(atsFromText(`apply: ${link}.`.replace(/\.$/, ''))).toEqual({
      ats,
      board,
    });
  });

  it('rejects look-alike hosts, http, custom domains and bad boards', () => {
    expect(atsFromText('https://jobs.ashbyhq.com.example.net/acme')).toBeNull();
    expect(atsFromText('http://jobs.lever.co/acme')).toBeNull();
    expect(atsFromText('https://careers.example.com/jobs')).toBeNull();
    expect(atsFromText('https://jobs.lever.co/-bad_board')).toBeNull();
    expect(atsFromText('https://a.b.recruitee.com/')).toBeNull();
    expect(atsFromText('https://jobs.lever.co/')).toBeNull();
  });

  it('takes the first valid link', () => {
    expect(
      atsFromText(
        'see http://jobs.lever.co/no https://jobs.lever.co/one https://jobs.ashbyhq.com/two',
      ),
    ).toEqual({ ats: 'lever', board: 'one' });
  });
});

describe('passesRules', () => {
  const base = { remote: null, text: '' };
  it('fails a role mismatch and a location drop', () => {
    expect(
      passesRules({ ...base, title: 'Android Developer', location: 'Remote' }, [
        'english',
      ]),
    ).toBe(false);
    expect(
      passesRules(
        {
          ...base,
          title: 'Frontend Engineer',
          location: 'Remote (US only)',
          text: 'US only',
        },
        ['english'],
      ),
    ).toBe(false);
  });

  it.each([
    ['Based in Europe', true],
    ['', true],
    ['Remote within Germany only', false],
  ])('judges "Berlin or Remote" by its text: "%s"', (text, passes) => {
    const item = {
      title: 'Frontend Engineer',
      location: 'Berlin or Remote',
      remote: null,
      text,
    };
    expect(passesRules(item, ['english'])).toBe(passes);
  });

  it('passes a multi-role line', () => {
    const title = 'Senior Frontend Engineer / Android Engineer | Remote (EU)';
    expect(passesRules({ ...base, title, location: title }, ['english'])).toBe(
      true,
    );
  });
});

const lever = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `l${i}`,
    text: 'Frontend Engineer',
    categories: { location: 'Remote, Poland' },
    hostedUrl: `https://jobs.lever.co/acme/l${i}`,
    createdAt: 0,
    description: '',
    lists: [],
  }));
const greenhouse = (n: number) => ({
  jobs: Array.from({ length: n }, (_, i) => ({
    id: i,
    title: 'Frontend Engineer',
    location: { name: 'Remote, Poland' },
    departments: [],
    offices: [],
    absolute_url: `https://example.com/${i}`,
    content: '',
    first_published: null,
    updated_at: '',
  })),
});

// routes: url substring → Response factory; anything else is `other`
const fake = (routes: Record<string, number | object>, other = 404) =>
  (async (url: string) => {
    for (const [part, body] of Object.entries(routes))
      if (url.includes(part))
        return typeof body === 'number'
          ? new Response('x', { status: body })
          : Response.json(body);
    if (url.includes('smartrecruiters'))
      return Response.json({ offset: 0, totalFound: 0, content: [] });
    return new Response('x', { status: other });
  }) as unknown as typeof fetch;

const deps = (fetchFn: typeof fetch) => ({
  fetchFn,
  spokenLanguages: ['english'],
});

describe('matchBoard', () => {
  it('gives none for a linked board with 0 postings', async () => {
    const fetchFn = fake({ 'boards/acme/': { jobs: [] } });
    expect(
      await matchBoard(
        { company: 'Acme', text: 'https://boards.greenhouse.io/acme' },
        deps(fetchFn),
      ),
    ).toEqual({ kind: 'none' });
  });

  it('takes the linked board with its counts', async () => {
    const fetchFn = fake({ 'boards/acme/': greenhouse(2) });
    expect(
      await matchBoard(
        { company: 'Zed', text: 'https://boards.greenhouse.io/acme' },
        deps(fetchFn),
      ),
    ).toEqual({
      kind: 'board',
      ats: 'greenhouse',
      board: 'acme',
      open: 2,
      ok: 2,
    });
  });

  it('probes and takes the biggest board', async () => {
    const fetchFn = fake({
      'boards/acme/': greenhouse(40),
      'postings/acme': lever(3),
    });
    expect(
      await matchBoard({ company: 'Acme', text: '' }, deps(fetchFn)),
    ).toEqual({
      kind: 'board',
      ats: 'greenhouse',
      board: 'acme',
      open: 40,
      ok: 40,
    });
  });

  it('retries on a 503 with no hit, gives none on 404 only', async () => {
    expect(
      await matchBoard(
        { company: 'Acme', text: '' },
        deps(fake({ 'postings/acme': 503 })),
      ),
    ).toEqual({ kind: 'retry' });
    expect(
      await matchBoard({ company: 'Acme', text: '' }, deps(fake({}))),
    ).toEqual({ kind: 'none' });
  });

  it('retries when the linked board fails with a 5xx', async () => {
    expect(
      await matchBoard(
        { company: 'Acme', text: 'https://jobs.lever.co/acme' },
        deps(fake({ 'postings/acme': 503 })),
      ),
    ).toEqual({ kind: 'retry' });
  });
});

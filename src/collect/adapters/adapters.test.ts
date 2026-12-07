import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ADAPTERS, HttpError, type AtsName } from './index.ts';

const ATS: AtsName[] = [
  'greenhouse',
  'lever',
  'ashby',
  'recruitee',
  'workable',
  'smartrecruiters',
  'personio',
  'teamtailor',
  'bamboohr',
  'traffit',
];

// What the board's URLs answered when the fixture was saved, as a fetch stand-in.
// Personio is XML in two versions, English and each posting's own language;
// SmartRecruiters and BambooHR need a list and one detail per posting, saved as { list, details }.
function fixtureFetch(ats: AtsName): typeof fetch {
  if (ats === 'personio') {
    return (async (url: string) => {
      const file = url.endsWith('language=en')
        ? 'personio'
        : 'personio-default';
      return new Response(readFileSync(`test/fixtures/${file}.xml`, 'utf8'));
    }) as unknown as typeof fetch;
  }
  const saved = JSON.parse(readFileSync(`test/fixtures/${ats}.json`, 'utf8'));
  return (async (url: string) => {
    if (ats === 'smartrecruiters') {
      const id = url.split('/postings/')[1];
      return Response.json(id ? saved.details[id] : saved.list);
    }
    if (ats === 'bamboohr') {
      const id = url.match(/careers\/(\d+)\/detail$/)?.[1];
      return Response.json(id ? saved.details[id] : saved.list);
    }
    return Response.json(saved);
  }) as unknown as typeof fetch;
}

// A stand-in for the global fetch that always answers with the given response
const fakeFetch = (res: Response) =>
  (async () => res) as unknown as typeof fetch;

// The adapter run end to end on the saved response, as if the API had answered with it
const parseFixture = (ats: AtsName) =>
  ADAPTERS[ats]('some-board', fixtureFetch(ats));

describe.each(ATS)('%s adapter', (ats) => {
  it('parses the saved response', async () => {
    const postings = await parseFixture(ats);

    expect(postings.length).toBeGreaterThan(0);
    const first = postings[0];
    expect(first.atsJobId).not.toBe('');
    expect(first.title).not.toBe('');
    expect(first.url).toMatch(/^https:\/\//);
    expect(first.descriptionText).not.toContain('<');
    expect(first.descriptionText).not.toContain('&lt;'); // Greenhouse escapes its HTML twice
  });

  it('gives string ids, trimmed titles and valid dates for every posting', async () => {
    for (const p of await parseFixture(ats)) {
      expect(typeof p.atsJobId).toBe('string');
      expect(p.title).toBe(p.title.trim());
      if (p.publishedAt)
        expect(Number.isNaN(p.publishedAt.getTime())).toBe(false);
    }
  });

  it('throws HttpError on a 500', async () => {
    const fetchFn = fakeFetch(new Response('oops', { status: 500 }));
    await expect(ADAPTERS[ats]('some-board', fetchFn)).rejects.toBeInstanceOf(
      HttpError,
    );
  });
});

describe('personio adapter', () => {
  it('falls back to the own-language text when a posting has no English one', async () => {
    const postings = await parseFixture('personio');

    // the saved English feed has descriptions for 1 of 11 postings
    for (const p of postings) {
      expect(p.descriptionText).not.toBe('');
      expect(p.publishedAt).not.toBeNull();
    }
  });
});

describe('traffit adapter', () => {
  it('reads pages until one is not full', async () => {
    const [post] = JSON.parse(
      readFileSync('test/fixtures/traffit.json', 'utf8'),
    );
    const pages: string[] = [];
    const fetchFn = (async (_url: string, init: RequestInit) => {
      const page = (init.headers as Record<string, string>)[
        'X-Request-Current-Page'
      ];
      pages.push(page);
      const size = page === '1' ? 100 : 1;
      return Response.json(
        Array.from({ length: size }, (_, i) => ({
          ...post,
          id: `${page}-${i}`,
        })),
      );
    }) as unknown as typeof fetch;

    const postings = await ADAPTERS.traffit('some-board', fetchFn);

    expect(pages).toEqual(['1', '2']);
    expect(postings).toHaveLength(101);
  });
});

describe('bamboohr adapter', () => {
  it('keeps the country of an opening that has no city', async () => {
    const { parse } = await import('./bamboohr.ts');
    const none = { city: null, state: null };
    const [posting] = parse(
      [
        {
          id: '1',
          jobOpeningName: 'Senior Frontend Engineer',
          departmentLabel: null,
          location: none,
          atsLocation: { ...none, country: 'Poland' },
          isRemote: true,
        },
      ],
      [
        {
          result: {
            jobOpening: {
              jobOpeningShareUrl: 'https://x.bamboohr.com/careers/1',
              description: '<p>React</p>',
              datePosted: null,
            },
          },
        },
      ],
    );

    expect(posting.location).toBe('Poland');
    expect(posting.remote).toBe(true);
  });
});

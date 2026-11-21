import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ADAPTERS, HttpError, PARSERS, type AtsName } from './index.ts';

const ATS: AtsName[] = [
  'greenhouse',
  'lever',
  'ashby',
  'recruitee',
  'workable',
];

function fixture(ats: AtsName): unknown {
  return JSON.parse(readFileSync(`test/fixtures/${ats}.json`, 'utf8'));
}

// A stand-in for the global fetch that always answers with the given response
const fakeFetch = (res: Response) =>
  (async () => res) as unknown as typeof fetch;

describe.each(ATS)('%s adapter', (ats) => {
  it('parses the saved response', () => {
    const postings = PARSERS[ats](fixture(ats));

    expect(postings.length).toBeGreaterThan(0);
    const first = postings[0];
    expect(first.atsJobId).not.toBe('');
    expect(first.title).not.toBe('');
    expect(first.url).toMatch(/^https:\/\//);
    expect(first.descriptionText).not.toContain('<');
    expect(first.descriptionText).not.toContain('&lt;'); // Greenhouse escapes its HTML twice
  });

  it('gives string ids, trimmed titles and valid dates for every posting', () => {
    for (const p of PARSERS[ats](fixture(ats))) {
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

  it('returns parsed postings on a 200', async () => {
    const fetchFn = fakeFetch(Response.json(fixture(ats)));
    expect((await ADAPTERS[ats]('some-board', fetchFn)).length).toBeGreaterThan(
      0,
    );
  });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readSettings } from './discover-settings.ts';
import { readJobicy } from './discover-jobicy.ts';

function fake() {
  const urls: string[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(url);
    return new Response(readFileSync('test/fixtures/jobicy.json', 'utf8'), {
      status: 200,
    });
  }) as unknown as typeof fetch;
  return { fetchFn, urls };
}

describe('readJobicy', () => {
  it('maps fields per the B2 table and merges the keywords by id', async () => {
    const { fetchFn } = fake();
    const items = await readJobicy(fetchFn, readSettings({}));
    expect(items.map((i) => i.id)).toEqual(['100001', '100002']); // 3 keywords, same ids
    expect(items[0]).toMatchObject({
      source: 'jobicy',
      company: 'Umbrella Example',
      title: 'Frontend Engineer',
      location: 'Germany, Netherlands',
      remote: true,
      url: 'https://example.com/jobs/100001-frontend-engineer',
      postedAt: new Date('2026-12-17T12:00:00+00:00'),
    });
    expect(items[0].text).toBe(
      'Build UIs & tools. Apply: https://jobs.lever.co/umbrella-example link',
    ); // HTML decoded, href kept (B1)
  });
  it('maps a bad date to null and keeps the good items', async () => {
    const body = JSON.stringify({
      jobs: [
        { id: 1, companyName: 'A', jobTitle: 'T', pubDate: 'not a date' },
        {
          id: 2,
          companyName: 'B',
          jobTitle: 'T',
          pubDate: '2026-12-16T08:00:00Z',
        },
      ],
    });
    const f = (async () => new Response(body)) as unknown as typeof fetch;
    const items = await readJobicy(f, {
      keywords: ['x'],
      jobicyRegion: 'europe',
    });
    expect(items.map((i) => i.postedAt)).toEqual([
      null,
      new Date('2026-12-16T08:00:00Z'),
    ]);
  });
  it('asks only jobicy.com with fixed keywords', async () => {
    const { fetchFn, urls } = fake();
    const settings = readSettings({});
    await readJobicy(fetchFn, settings);
    expect(urls.length).toBe(settings.keywords.length);
    for (const u of urls) {
      const url = new URL(u);
      expect(url.host).toBe('jobicy.com');
      expect([...url.searchParams.keys()].sort()).toEqual([
        'count',
        'geo',
        'tag',
      ]);
      expect(settings.keywords).toContain(url.searchParams.get('tag'));
      expect(url.searchParams.get('geo')).toBe('europe');
    }
  });
  it('holds no e-mail address and fails on an unexpected answer', async () => {
    const { fetchFn } = fake();
    expect(
      JSON.stringify(await readJobicy(fetchFn, readSettings({}))),
    ).not.toMatch(/\w@\w/);
    const bad = (async () =>
      new Response('{"x":1}')) as unknown as typeof fetch;
    await expect(readJobicy(bad, readSettings({}))).rejects.toThrow();
  });
});

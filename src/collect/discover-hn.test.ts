import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readHn } from './discover-hn.ts';

const load = (n: string): string => readFileSync(`test/fixtures/${n}`, 'utf8');
const NOW = new Date(2026, 11, 18);

function fake(thread = load('hn-thread.json')) {
  const urls: string[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(url);
    const body = url.includes('tags=story') ? thread : load('hn-comments.json');
    return new Response(body, { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchFn, urls };
}

describe('readHn', () => {
  it('maps top-level comments per the B2 table, skips replies and lines without separator', async () => {
    const { fetchFn } = fake();
    const r = await readHn(fetchFn, NOW);
    if (r.status !== 'ok') throw new Error('expected ok');
    expect(r.items.map((i) => i.id)).toEqual(['9000101', '9000102']);
    const [a] = r.items;
    expect(a).toMatchObject({
      source: 'hn',
      company: 'Acme Widgets',
      title: 'Senior Frontend Engineer | Remote (EU) | Full-time',
      location: 'Senior Frontend Engineer | Remote (EU) | Full-time',
      remote: null,
      url: 'https://news.ycombinator.com/item?id=9000101',
      postedAt: new Date('2026-12-03T10:00:00Z'),
    });
    expect(a.text).toContain('widgets & more'); // HTML decoded
    expect(a.text).toContain('https://boards.greenhouse.io/acmewidgets');
    expect(a.text).not.toMatch(/<|&amp;|&#x2F;/);
  });
  it('maps a bad date to null and keeps the other items', async () => {
    const comments = JSON.parse(load('hn-comments.json'));
    comments.hits[0].created_at = 'garbage';
    const f = (async (url: string) =>
      new Response(
        url.includes('tags=story')
          ? load('hn-thread.json')
          : JSON.stringify(comments),
      )) as unknown as typeof fetch;
    const r = await readHn(f, NOW);
    if (r.status !== 'ok') throw new Error('expected ok');
    expect(r.items.map((i) => i.postedAt)).toEqual([
      null,
      new Date('2026-12-04T11:30:00Z'),
    ]);
  });
  it('holds no author name or e-mail address (FR-007)', async () => {
    const { fetchFn } = fake();
    const r = await readHn(fetchFn, NOW);
    const all = JSON.stringify(r);
    expect(all).not.toMatch(/fake_poster/);
    expect(all).not.toMatch(/\S+@\S+/);
    expect(load('hn-comments.json') + load('hn-thread.json')).not.toMatch(
      /\w@\w/,
    );
  });
  it('asks only the official host with fixed queries', async () => {
    const { fetchFn, urls } = fake();
    await readHn(fetchFn, NOW);
    expect(urls.length).toBe(2);
    for (const u of urls) expect(new URL(u).host).toBe('hn.algolia.com');
    expect(urls[0]).toContain('query=Ask%20HN%3A%20Who%20is%20hiring');
  });
  it('gives none when the thread of the month is not out', async () => {
    const { fetchFn, urls } = fake();
    expect(await readHn(fetchFn, new Date(2027, 0, 5))).toEqual({
      status: 'none',
    });
    expect(urls.length).toBe(1);
  });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readWwr } from './discover-wwr.ts';

function fake(xml = readFileSync('test/fixtures/wwr.xml', 'utf8')) {
  const urls: string[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(url);
    return new Response(xml, { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchFn, urls };
}

describe('readWwr', () => {
  it('maps items per the B2 table and skips a title without a company prefix', async () => {
    const { fetchFn } = fake();
    const items = await readWwr(fetchFn);
    expect(items.map((i) => i.company)).toEqual([
      'Stark Example',
      'Wayne Example',
    ]);
    expect(items[0]).toMatchObject({
      source: 'wwr',
      id: 'https://example.com/remote-jobs/stark-example-senior-full-stack-engineer',
      title: 'Senior Full-Stack Engineer',
      location: 'Anywhere in the World',
      remote: true,
      postedAt: new Date('Mon, 16 Nov 2026 15:09:29 +0000'),
    });
    expect(items[0].url).toContain('utm_source=rss&utm_medium=feed'); // &amp; decoded
    expect(items[0].text).toBe(
      'Build things & more. Apply at https://apply.workable.com/stark-example here',
    ); // HTML decoded
    expect(items[1].text).toBe('CDATA text.');
  });
  const item = (t: string, d: string, g: string, desc = 'x') =>
    `<item>${t}<description>${desc}</description><pubDate>${d}</pubDate><guid>${g}</guid></item>`;
  it('maps a bad date to null and decodes the description once', async () => {
    const xml = `<rss><channel>${item('<title>A: T</title>', 'garbage', 'g1', '&amp;lt;b&amp;gt;')}${item('<title>B: T</title>', 'Mon, 16 Nov 2026 15:09:29 +0000', 'g2')}</channel></rss>`;
    const items = await readWwr(fake(xml).fetchFn);
    expect(items.map((i) => i.postedAt?.toISOString() ?? null)).toEqual([
      null,
      '2026-11-16T15:09:29.000Z',
    ]);
    expect(items[0].text).toBe('<b>'); // literal text, not decoded a third time
  });
  it('lets the other items through when one is malformed', async () => {
    const xml = `<rss><channel>${item('', 'x', 'g0')}<item><title>Broken: T</title><guid>gb</guid>${item('<title>Good: T</title>', 'x', 'g3')}</channel></rss>`;
    const items = await readWwr(fake(xml).fetchFn);
    expect(items.map((i) => i.id)).toContain('g3');
    expect(items.map((i) => i.company)).not.toContain('');
  });
  it('asks only weworkremotely.com with no query string, and holds no e-mail', async () => {
    const { fetchFn, urls } = fake();
    const items = await readWwr(fetchFn);
    expect(urls).toHaveLength(1);
    const u = new URL(urls[0]);
    expect(u.host).toBe('weworkremotely.com');
    expect(u.search).toBe('');
    expect(JSON.stringify(items)).not.toMatch(/\w@\w/);
  });
});

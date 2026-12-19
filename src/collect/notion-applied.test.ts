import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readApplied } from './notion-applied.js';
import type { NotionSettings } from './notion-settings.js';

const fx = (name: string): unknown =>
  JSON.parse(readFileSync(`test/fixtures/${name}`, 'utf8'));
const ID = '11111111-2222-3333-4444-555566667777';
const RAW = '11111111222233334444555566667777';
const settings = (dataSourceId = ID): NotionSettings => ({
  on: true,
  token: 'secret_abc',
  dataSourceId,
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

type Call = { url: string; method: string; headers: Headers; body: unknown };
function fake(
  handler: (call: Call, n: number) => Response | Promise<Response>,
) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const call: Call = {
      url,
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: init?.body ? JSON.parse(init.body as string) : undefined,
    };
    calls.push(call);
    return handler(call, calls.length);
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}
// schema, then page 1, then page 2
const happy = (call: Call, n: number) =>
  n === 1
    ? json(fx('notion-schema.json'))
    : json(fx(n === 2 ? 'notion-page-1.json' : 'notion-page-2.json'));

afterEach(() => vi.useRealTimers());

describe('readApplied', () => {
  it('reads two pages into the five fields only (FR-002)', async () => {
    const { fetchFn } = fake(happy);
    const r = await readApplied(fetchFn, settings());
    expect(r).toEqual({
      ok: true,
      rows: [
        {
          company: 'Acme Labs',
          role: 'Frontend Engineer',
          postingUrl: 'https://boards.greenhouse.io/acme/jobs/123',
          status: 'In progress',
          appliedOn: '2026-11-14',
        },
        {
          company: 'Beta Inc',
          role: 'Backend Engineer',
          postingUrl: '',
          status: null,
          appliedOn: null,
        },
        {
          company: 'Gamma GmbH',
          role: 'Data Engineer',
          postingUrl: 'https://example.com/jobs/9',
          status: 'Some New Option',
          appliedOn: '2026-12-01',
        },
        {
          company: 'Delta Co',
          role: 'SRE',
          postingUrl: 'https://jobs.lever.co/delta/abc',
          status: null,
          appliedOn: null,
        },
      ],
    });
    expect(JSON.stringify(r)).not.toMatch(/private|aaaaaaaa/);
  });

  it('sends only the allowed requests (FR-006, FR-007)', async () => {
    const { fetchFn, calls } = fake(happy);
    await readApplied(fetchFn, settings(`collection://${ID}`));
    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST', 'POST']);
    const q =
      `https://api.notion.com/v1/data_sources/${RAW}/query` +
      '?filter_properties=Company&filter_properties=Role&filter_properties=Posting%20URL' +
      '&filter_properties=Status&filter_properties=Applied';
    expect(calls[0].url).toBe(`https://api.notion.com/v1/data_sources/${RAW}`);
    expect(calls[1].url).toBe(q);
    expect(calls[2].url).toBe(q);
    expect(calls[0].body).toBeUndefined();
    expect(calls[1].body).toEqual({ page_size: 100 });
    expect(calls[2].body).toEqual({
      page_size: 100,
      start_cursor: 'cursor-two',
    });
    for (const c of calls) {
      expect(c.headers.get('authorization')).toBe('Bearer secret_abc');
      expect(c.headers.get('notion-version')).toBe('2026-12-01');
      expect(c.url).not.toContain('secret_abc');
      expect(JSON.stringify(c.body ?? '')).not.toContain('secret_abc');
    }
  });

  it('cuts Company to 120 characters', async () => {
    const page = fx('notion-page-2.json') as any;
    page.results[0].properties.Company.title = [
      { plain_text: 'x'.repeat(300) },
    ];
    const { fetchFn } = fake((_c, n) =>
      json(n === 1 ? fx('notion-schema.json') : page),
    );
    const r = await readApplied(fetchFn, settings());
    expect(r.ok && r.rows[0].company).toHaveLength(120);
  });

  it('fails with config and no request for a bad id', async () => {
    const { fetchFn, calls } = fake(happy);
    expect(await readApplied(fetchFn, settings('not-an-id'))).toEqual({
      ok: false,
      reason: 'config',
    });
    expect(calls).toHaveLength(0);
  });

  it.each([401, 500, 429])(
    'fails with http %i, no error body read',
    async (s) => {
      const { fetchFn } = fake(() => json({ message: 'secret_abc' }, s));
      const r = await readApplied(fetchFn, settings());
      expect(r).toEqual({ ok: false, reason: 'http', httpStatus: s });
    },
  );

  it('fails with http when the second page fails', async () => {
    const { fetchFn } = fake((c, n) => (n === 3 ? json({}, 502) : happy(c, n)));
    expect(await readApplied(fetchFn, settings())).toEqual({
      ok: false,
      reason: 'http',
      httpStatus: 502,
    });
  });

  it('fails with body for non-JSON', async () => {
    const { fetchFn } = fake(() => new Response('<html>', { status: 200 }));
    expect(await readApplied(fetchFn, settings())).toEqual({
      ok: false,
      reason: 'body',
    });
  });

  it('fails with network and leaks no token from the thrown error', async () => {
    const fetchFn = (async () => {
      throw new Error('boom secret_abc');
    }) as unknown as typeof fetch;
    const r = await readApplied(fetchFn, settings());
    expect(r).toEqual({ ok: false, reason: 'network' });
    expect(JSON.stringify(r)).not.toContain('secret_abc');
  });

  it('fails with schema when Posting URL is missing', async () => {
    const schema = fx('notion-schema.json') as any;
    delete schema.properties['Posting URL'];
    const { fetchFn } = fake(() => json(schema));
    expect(await readApplied(fetchFn, settings())).toEqual({
      ok: false,
      reason: 'schema',
    });
  });

  it('fails with schema when a property has the wrong type', async () => {
    const schema = fx('notion-schema.json') as any;
    schema.properties.Applied.type = 'number';
    const { fetchFn } = fake(() => json(schema));
    expect(await readApplied(fetchFn, settings())).toEqual({
      ok: false,
      reason: 'schema',
    });
  });

  it('fails with incomplete when a page says so', async () => {
    const page = fx('notion-page-2.json') as any;
    page.request_status = { type: 'incomplete' };
    const { fetchFn } = fake((_c, n) =>
      json(n === 1 ? fx('notion-schema.json') : page),
    );
    expect(await readApplied(fetchFn, settings())).toEqual({
      ok: false,
      reason: 'incomplete',
    });
  });

  it('fails with body when results is missing', async () => {
    const { fetchFn } = fake((_c, n) =>
      json(n === 1 ? fx('notion-schema.json') : { has_more: false }),
    );
    expect(await readApplied(fetchFn, settings())).toEqual({
      ok: false,
      reason: 'body',
    });
  });

  it('fails with body when has_more has no cursor', async () => {
    const page = fx('notion-page-1.json') as any;
    page.next_cursor = null;
    const { fetchFn } = fake((_c, n) =>
      json(n === 1 ? fx('notion-schema.json') : page),
    );
    expect(await readApplied(fetchFn, settings())).toEqual({
      ok: false,
      reason: 'body',
    });
  });

  it('stops after 50 pages', async () => {
    const { fetchFn, calls } = fake((_c, n) =>
      json(n === 1 ? fx('notion-schema.json') : fx('notion-page-1.json')),
    );
    expect(await readApplied(fetchFn, settings())).toEqual({
      ok: false,
      reason: 'incomplete',
    });
    expect(calls).toHaveLength(51);
  });

  it('times out after 60 s when the server never answers (D12)', async () => {
    vi.useFakeTimers();
    const fetchFn = ((_u: string, init?: RequestInit) =>
      new Promise((_res, rej) =>
        init?.signal?.addEventListener('abort', () =>
          rej(new DOMException('aborted', 'AbortError')),
        ),
      )) as unknown as typeof fetch;
    const p = readApplied(fetchFn, settings());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await p).toEqual({ ok: false, reason: 'timeout' });
  });
});

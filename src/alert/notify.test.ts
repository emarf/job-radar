import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  deliver,
  sendMac,
  sendTelegram,
  sendTest,
  telegramConfig,
  writeListFile,
  type Channels,
  type FetchFn,
  type Runner,
} from './notify.ts';
import type { Digest, SummaryInput } from './text.ts';

const now = new Date('2026-12-18T12:00:00Z');
const digest: Digest = {
  now,
  postings: [
    {
      title: `Eng "x" $(rm -rf ~) ' ;`,
      company: 'Acme',
      url: 'https://acme.example/1',
      score: 0.7,
      publishedAt: null,
      firstSeenAt: now,
    },
  ],
};
const cfg = { token: '123:SECRET-tok', chatId: '42' };
const okRes = { status: 200, json: async () => ({ ok: true }) };
const folder = () => mkdtempSync(join(tmpdir(), 'notify-'));
const chans = (o: Partial<Channels> = {}): Channels => ({
  runner: vi.fn(async (_f: string, _a: string[]) => ({})) as unknown as Runner,
  fetchFn: vi.fn(
    async (_u: string, _i: unknown) => okRes,
  ) as unknown as FetchFn,
  telegram: cfg,
  folder: folder(),
  ...o,
});
const down = () => {
  throw new Error('boom\nsecond line');
};

describe('sendMac', () => {
  it('passes title, message and -open as separate argv items', async () => {
    const run = vi.fn(async (_f: string, _a: string[]) => ({}));
    const title = `a "b" $(touch /tmp/x) 'c'`;
    const r = await sendMac(
      run as unknown as Runner,
      { title, body: '`id`' },
      '/tmp/my list.html',
    );
    expect(r).toEqual({ ok: true, error: null });
    expect(run.mock.calls[0]![0]).toBe('terminal-notifier');
    expect(run.mock.calls[0]![1]).toEqual([
      '-title',
      title,
      '-message',
      '`id`',
      '-open',
      'file:///tmp/my%20list.html',
    ]);
  });

  it('escapes a leading [ ( { " or - for terminal-notifier', async () => {
    for (const c of ['[', '(', '{', '"', '-']) {
      const run = vi.fn(async (_f: string, _a: string[]) => ({}));
      await sendMac(
        run as unknown as Runner,
        { title: `${c}Remote] Eng`, body: `${c}body` },
        '/x',
      );
      const a = run.mock.calls[0]![1];
      expect(a[1]).toBe(`\\${c}Remote] Eng`);
      expect(a[3]).toBe(`\\${c}body`);
    }
  });

  it('leaves other values unchanged', async () => {
    const run = vi.fn(async (_f: string, _a: string[]) => ({}));
    await sendMac(
      run as unknown as Runner,
      { title: 'Eng [Remote]', body: 'a-b' },
      '/x',
    );
    expect(run.mock.calls[0]![1].slice(0, 4)).toEqual([
      '-title',
      'Eng [Remote]',
      '-message',
      'a-b',
    ]);
  });

  it('keeps only the first line of an error', async () => {
    const r = await sendMac(
      down as unknown as Runner,
      { title: 't', body: 'b' },
      '/x',
    );
    expect(r).toEqual({ ok: false, error: 'boom' });
  });

  it('falls back to osascript when terminal-notifier is missing (decision 9)', async () => {
    const run = vi.fn(async (file: string, _a: string[]) => {
      if (file === 'terminal-notifier')
        throw Object.assign(new Error('nf'), { code: 'ENOENT' });
      return {};
    });
    const r = await sendMac(
      run as unknown as Runner,
      { title: 'T $(x)', body: 'B' },
      '/x',
    );
    expect(r).toEqual({ ok: true, error: null, fallback: true });
    const args = run.mock.calls[1]![1] as string[];
    expect(args.slice(-2)).toEqual(['T $(x)', 'B']);
    expect(args[1]).not.toContain('T $(x)');
  });
});

describe('sendTelegram', () => {
  it('posts JSON to the bot URL without parse_mode', async () => {
    const f = vi.fn(async (_u: string, _i: unknown) => okRes);
    expect(await sendTelegram(f as unknown as FetchFn, cfg, 'hi')).toEqual({
      ok: true,
      error: null,
    });
    const [url, init] = f.mock.calls[0] as unknown as [
      string,
      { method: string; body: string; signal: AbortSignal },
    ];
    expect(url).toBe(`https://api.telegram.org/bot${cfg.token}/sendMessage`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      chat_id: '42',
      text: 'hi',
      link_preview_options: { is_disabled: true },
    });
    expect(init.body).not.toContain('parse_mode');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('sends the token only to api.telegram.org, never in the body', async () => {
    const f = vi.fn(async (_u: string, _i: unknown) => okRes);
    await sendTelegram(f as unknown as FetchFn, cfg, 'hi');
    const [url, init] = f.mock.calls[0] as unknown as [
      string,
      { body: string },
    ];
    expect(new URL(url).hostname).toBe('api.telegram.org');
    expect(init.body).not.toContain(cfg.token);
  });

  it('gives an error text without the token (FR-014)', async () => {
    const f = async () => {
      throw new Error(
        `fetch failed https://api.telegram.org/bot${cfg.token}/sendMessage`,
      );
    };
    const r = await sendTelegram(f as unknown as FetchFn, cfg, 'hi');
    expect(r.ok).toBe(false);
    expect(r.error).not.toContain('SECRET');
  });

  it('counts HTTP errors, not-ok bodies and timeouts as failed', async () => {
    const http = async () => ({ status: 401, json: async () => ({}) });
    expect(
      (await sendTelegram(http as unknown as FetchFn, cfg, 'x')).error,
    ).toBe('telegram: HTTP 401');
    const bad = async () => ({
      status: 200,
      json: async () => ({ ok: false }),
    });
    expect((await sendTelegram(bad as unknown as FetchFn, cfg, 'x')).ok).toBe(
      false,
    );
    const to = async () => {
      throw new DOMException('t', 'TimeoutError');
    };
    expect(await sendTelegram(to as unknown as FetchFn, cfg, 'x')).toEqual({
      ok: false,
      error: 'telegram: timeout',
    });
  });
});

describe('telegramConfig', () => {
  it('is on only with both values', () => {
    expect(
      telegramConfig({ TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: 'c' }),
    ).toEqual({
      on: true,
      config: { token: 't', chatId: 'c' },
    });
    expect(telegramConfig({ TELEGRAM_BOT_TOKEN: 't' })).toEqual({
      on: false,
      missing: ['TELEGRAM_CHAT_ID'],
    });
    expect(telegramConfig({ TELEGRAM_BOT_TOKEN: ' ' })).toEqual({
      on: false,
      missing: ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'],
    });
  });
});

describe('writeListFile', () => {
  it('writes digest-<UTC timestamp>.html in the folder', () => {
    const p = writeListFile(join(folder(), 'sub'), now, '<p>x</p>');
    expect(p).toMatch(/digest-2026-12-18T12-00-00-000Z\.html$/);
    expect(readFileSync(p, 'utf8')).toBe('<p>x</p>');
  });
});

describe('deliver (D12)', () => {
  it('both fine: both called, mac gets the list file', async () => {
    const c = chans();
    const r = await deliver(c, digest, null);
    expect(r.anyDelivered).toBe(true);
    expect(r.telegram).toEqual({ ok: true, error: null });
    const argv = (c.runner as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0]![1] as string[];
    expect(argv[argv.indexOf('-open') + 1]).toMatch(
      /^file:\/\/.*digest-.*\.html$/,
    );
  });

  it('notes go to the list file (spec 002-more-companies B9)', async () => {
    const c = chans();
    await deliver(c, digest, null, ['2 companies added']);
    const argv = (c.runner as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0]![1] as string[];
    const file = new URL(argv[argv.indexOf('-open') + 1]!).pathname;
    expect(readFileSync(file, 'utf8')).toContain('2 companies added');
  });

  // spec 007-radar-health D7
  it('the health line goes to Telegram and the list file, not to the notification', async () => {
    const c = chans();
    await deliver(c, digest, 'health: 1 problem. More: radar health');
    const argv = (c.runner as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0]![1] as string[];
    const file = new URL(argv[argv.indexOf('-open') + 1]!).pathname;
    expect(readFileSync(file, 'utf8')).toContain('<p>health: 1 problem.');
    expect(argv.slice(0, argv.indexOf('-open')).join(' ')).not.toContain(
      'health',
    );
    expect(
      JSON.parse(
        (c.fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![1]
          .body,
      ).text,
    ).toContain('\nhealth: 1 problem.');
  });

  // spec 004-hourly-summary D8: summary goes to Telegram only
  it('summary: Telegram text has it, notification and list file do not', async () => {
    const summary: SummaryInput = {
      since: new Date(now.getFullYear(), now.getMonth(), now.getDate()), // local midnight: same local day in every time zone
      companies: { ok: 1, failed: 0 },
      counts: { total: 0, location: 0, role: 0, unclear: 0, fit: 0 },
      hidden: null,
      notion: 'off',
      discovery: { kind: 'not-run' },
    };
    const run = async (s?: SummaryInput) => {
      const c = chans();
      await deliver(c, digest, null, [], s);
      const argv = (c.runner as unknown as ReturnType<typeof vi.fn>).mock
        .calls[0]![1] as string[];
      const file = new URL(argv[argv.indexOf('-open') + 1]!).pathname;
      const body = JSON.parse(
        (c.fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![1]
          .body,
      ).text as string;
      return {
        argv: argv.slice(0, argv.indexOf('-open')),
        html: readFileSync(file, 'utf8'),
        body,
      };
    };
    const [a, b] = [await run(), await run(summary)];
    expect(b.body).toMatch(/\nsummary since \d\d:\d\d\n/);
    expect(a.body).not.toContain('summary since');
    expect(b.argv).toEqual(a.argv);
    expect(b.html).toBe(a.html);
  });

  it('Telegram down, Mac fine: delivered', async () => {
    const r = await deliver(
      chans({
        fetchFn: (async () => ({
          status: 500,
          json: async () => ({}),
        })) as unknown as FetchFn,
      }),
      digest,
      null,
    );
    expect(r.anyDelivered).toBe(true);
    expect(r.telegram!.ok).toBe(false);
  });

  it('Mac down, Telegram fine: delivered', async () => {
    const r = await deliver(
      chans({ runner: down as unknown as Runner }),
      digest,
      null,
    );
    expect(r.anyDelivered).toBe(true);
    expect(r.mac.ok).toBe(false);
  });

  it('both down and a timeout: not delivered', async () => {
    const to = async () => {
      throw new DOMException('t', 'TimeoutError');
    };
    const r = await deliver(
      chans({
        runner: down as unknown as Runner,
        fetchFn: to as unknown as FetchFn,
      }),
      digest,
      null,
    );
    expect(r.anyDelivered).toBe(false);
    expect(r.telegram!.error).toBe('telegram: timeout');
  });

  it('a hanging Mac does not delay Telegram', async () => {
    const f = vi.fn(async (_u: string, _i: unknown) => okRes);
    const c = chans({
      runner: (() => new Promise(() => {})) as unknown as Runner,
      fetchFn: f as unknown as FetchFn,
    });
    void deliver(c, digest, null);
    await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
  });

  it('Telegram off: only Mac is called', async () => {
    const c = chans({ telegram: null });
    const r = await deliver(c, digest, null);
    expect(c.fetchFn).not.toHaveBeenCalled();
    expect(r.telegram).toBeNull();
    expect(r.anyDelivered).toBe(true);
  });
});

describe('sendTest', () => {
  it('sends to both channels and reports each', async () => {
    const c = chans();
    const r = await sendTest(c, now);
    expect(c.runner).toHaveBeenCalledTimes(1);
    expect(c.fetchFn).toHaveBeenCalledTimes(1);
    expect(r.mac.ok && r.telegram!.ok).toBe(true);
  });
});

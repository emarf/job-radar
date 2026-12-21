import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  listFileHtml,
  notificationText,
  scrubToken,
  telegramText,
  type Digest,
  type FailingCompany,
  type SummaryInput,
} from './text.ts';

export const SEND_TIMEOUT_MS = 15_000; // spec 001-apply-early D12

// ok false = failed; fallback true = macOS used osascript, no click action (decision 9)
export type ChannelResult = {
  ok: boolean;
  error: string | null;
  fallback?: boolean;
};
export type Runner = (
  file: string,
  args: string[],
  opts: { timeout: number },
) => Promise<unknown>;
export type FetchFn = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
  },
) => Promise<{ status: number; json(): Promise<unknown> }>;
export type TelegramConfig = { token: string; chatId: string };

const firstLine = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).split('\n')[0]!.slice(0, 200);

// terminal-notifier reads values as property lists: a leading [ ( { " breaks them, a leading - looks like a flag
const tnEscape = (v: string) => (/^[[({"-]/.test(v) ? `\\${v}` : v);

// spec 001-apply-early D10: text goes in argv, never through a shell
export async function sendMac(
  runner: Runner,
  text: { title: string; body: string },
  listFile: string,
): Promise<ChannelResult> {
  const opts = { timeout: SEND_TIMEOUT_MS };
  try {
    await runner(
      'terminal-notifier',
      [
        '-title',
        tnEscape(text.title),
        '-message',
        tnEscape(text.body),
        '-open',
        pathToFileURL(listFile).href,
      ],
      opts,
    );
    return { ok: true, error: null };
  } catch (e) {
    if ((e as { code?: unknown }).code !== 'ENOENT')
      return { ok: false, error: firstLine(e) };
  }
  // decision 9: terminal-notifier missing; osascript gets the text as argv items, not in the script
  try {
    await runner(
      'osascript',
      [
        '-e',
        'on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv)\nend run',
        text.title,
        text.body,
      ],
      opts,
    );
    return { ok: true, error: null, fallback: true };
  } catch (e) {
    return { ok: false, error: firstLine(e), fallback: true };
  }
}

// spec 001-apply-early B6, D10, D12, FR-014 (R7): own error texts, token scrubbed
export async function sendTelegram(
  fetchFn: FetchFn,
  config: TelegramConfig,
  text: string,
): Promise<ChannelResult> {
  const fail = (error: string): ChannelResult => ({
    ok: false,
    error: scrubToken(error, config.token),
  });
  try {
    const res = await fetchFn(
      `https://api.telegram.org/bot${config.token}/sendMessage`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: config.chatId,
          text,
          link_preview_options: { is_disabled: true },
        }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      },
    );
    if (res.status !== 200) return fail(`telegram: HTTP ${res.status}`);
    const body = (await res.json()) as { ok?: unknown } | null;
    return body?.ok === true
      ? { ok: true, error: null }
      : fail('telegram: not ok');
  } catch (e) {
    const name = (e as { name?: string }).name;
    return fail(
      name === 'TimeoutError' || name === 'AbortError'
        ? 'telegram: timeout'
        : 'telegram: network error',
    );
  }
}

// B6: on only when both values are set
export function telegramConfig(
  env: Record<string, string | undefined>,
): { on: true; config: TelegramConfig } | { on: false; missing: string[] } {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHAT_ID?.trim();
  if (token && chatId) return { on: true, config: { token, chatId } };
  const missing = [];
  if (!token) missing.push('TELEGRAM_BOT_TOKEN');
  if (!chatId) missing.push('TELEGRAM_CHAT_ID');
  return { on: false, missing };
}

// R2: digest-<UTC timestamp>.html; returns the path
export function writeListFile(folder: string, now: Date, html: string): string {
  mkdirSync(folder, { recursive: true });
  const path = join(
    folder,
    `digest-${now.toISOString().replace(/[:.]/g, '-')}.html`,
  );
  writeFileSync(path, html);
  return path;
}

export type Channels = {
  runner: Runner;
  fetchFn: FetchFn;
  telegram: TelegramConfig | null; // null = off
  folder: string;
};
export type DeliveryReport = {
  mac: ChannelResult;
  telegram: ChannelResult | null; // null = off
  anyDelivered: boolean;
};

async function sendAll(
  c: Channels,
  now: Date,
  html: string,
  mac: { title: string; body: string },
  tgText: string,
): Promise<DeliveryReport> {
  // both sends start together: a slow Mac notifier cannot delay Telegram
  const [macResult, telegram] = await Promise.all([
    (async (): Promise<ChannelResult> => {
      try {
        return await sendMac(c.runner, mac, writeListFile(c.folder, now, html));
      } catch (e) {
        return { ok: false, error: firstLine(e) }; // list file not written
      }
    })(),
    c.telegram ? sendTelegram(c.fetchFn, c.telegram, tgText) : null,
  ]);
  return {
    mac: macResult,
    telegram,
    // spec 001-apply-early D12: sent when at least one channel delivered
    anyDelivered: macResult.ok || (telegram?.ok ?? false),
  };
}

export function deliver(
  c: Channels,
  digest: Digest,
  failing: FailingCompany[],
  notes: string[] = [],
  summary?: SummaryInput, // spec 004-hourly-summary D8: Telegram text only
): Promise<DeliveryReport> {
  return sendAll(
    c,
    digest.now,
    listFileHtml(digest, failing, notes),
    notificationText(digest),
    telegramText(digest, failing, notes, summary),
  );
}

// US4: test alert to both channels, one result each
export function sendTest(c: Channels, now: Date): Promise<DeliveryReport> {
  const msg = 'job-radar: test alert. The channel works.';
  return sendAll(
    c,
    now,
    `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>job-radar test</title></head><body><p>${msg}</p></body></html>\n`,
    { title: 'job-radar: test alert', body: 'The channel works.' },
    msg,
  );
}

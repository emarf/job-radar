import type { AppliedRow } from './applied-types.js';
import type { NotionSettings } from './notion-settings.js';

// spec 003-applied-filter D3, D12, FR-002, FR-006, FR-007, FR-013: a read-only, all-or-nothing read of five
// properties. Failure results are fixed codes; no Notion text and no token ever leave this file.
export type AppliedRead =
  | { ok: true; rows: AppliedRow[] }
  | {
      ok: false;
      reason:
        | 'config'
        | 'http'
        | 'network'
        | 'timeout'
        | 'body'
        | 'schema'
        | 'incomplete';
      httpStatus?: number;
    };

type Reason = Extract<AppliedRead, { ok: false }>['reason'];
class Fail extends Error {
  readonly reason: Reason;
  readonly httpStatus?: number;
  constructor(reason: Reason, httpStatus?: number) {
    super(reason);
    this.reason = reason;
    this.httpStatus = httpStatus;
  }
}

const NAMES = ['Company', 'Role', 'Posting URL', 'Status', 'Applied'] as const;
const TYPES: Record<(typeof NAMES)[number], string[]> = {
  Company: ['title', 'rich_text'],
  Role: ['title', 'rich_text'],
  'Posting URL': ['url', 'rich_text'],
  Status: ['status', 'select'],
  Applied: ['date'],
};
const API = 'https://api.notion.com/v1/data_sources/';
const MAX_PAGES = 50;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj =>
  v !== null && typeof v === 'object' ? (v as Obj) : {};

const text = (parts: unknown, max: number): string =>
  (Array.isArray(parts)
    ? parts.map((p) => String(obj(p).plain_text ?? '')).join('')
    : ''
  )
    .trim()
    .slice(0, max);

function cell(prop: unknown, max: number): string {
  const p = obj(prop);
  if (p.type === 'url')
    return typeof p.url === 'string' ? p.url.trim().slice(0, max) : '';
  return text(p[String(p.type)], max);
}

function buildRow(props: Obj): AppliedRow {
  const status = obj(props.Status);
  const name = obj(status[String(status.type)]).name;
  const start = obj(obj(props.Applied).date).start;
  const date = typeof start === 'string' ? start.slice(0, 10) : '';
  return {
    company: cell(props.Company, 120),
    role: cell(props.Role, 120),
    postingUrl: cell(props['Posting URL'], 2048),
    // R10: an empty or whitespace Status is null
    status: typeof name === 'string' ? name.trim().slice(0, 120) || null : null,
    appliedOn: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
  };
}

export async function readApplied(
  fetchFn: typeof fetch,
  settings: NotionSettings,
  budgetMs = 60_000,
): Promise<AppliedRead> {
  if (!settings.on) return { ok: false, reason: 'config' };
  const id = settings.dataSourceId
    .replace(/^collection:\/\//, '')
    .replaceAll('-', '');
  if (!/^[0-9a-f]{32}$/i.test(id)) return { ok: false, reason: 'config' };

  // R3: one timer for the whole read; setTimeout so fake timers move it
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, budgetMs);

  const call = async (url: string, body?: unknown): Promise<Obj> => {
    const response = await fetchFn(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${settings.token}`,
        'Notion-Version': '2026-12-01',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) throw new Fail('http', response.status); // body never read
    try {
      return obj(await response.json());
    } catch {
      throw new Fail('body');
    }
  };

  try {
    const schema = obj(obj(await call(`${API}${id}`)).properties);
    for (const n of NAMES)
      if (!TYPES[n].includes(String(obj(schema[n]).type)))
        throw new Fail('schema');

    const query =
      `${API}${id}/query?` +
      NAMES.map((n) => `filter_properties=${encodeURIComponent(n)}`).join('&');
    const rows: AppliedRow[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await call(query, {
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      });
      if (obj(res.request_status).type === 'incomplete')
        throw new Fail('incomplete');
      if (!Array.isArray(res.results)) throw new Fail('body');
      for (const r of res.results) rows.push(buildRow(obj(obj(r).properties)));
      if (res.has_more !== true) return { ok: true, rows };
      if (typeof res.next_cursor !== 'string' || !res.next_cursor)
        throw new Fail('body');
      cursor = res.next_cursor;
    }
    throw new Fail('incomplete'); // 50 pages: a capped list is a partial list (D12)
  } catch (e) {
    if (timedOut) return { ok: false, reason: 'timeout' };
    if (e instanceof Fail)
      return e.httpStatus === undefined
        ? { ok: false, reason: e.reason }
        : { ok: false, reason: e.reason, httpStatus: e.httpStatus };
    return { ok: false, reason: 'network' };
  } finally {
    clearTimeout(timer);
  }
}

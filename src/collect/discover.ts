import type { Db } from '../db.ts';
import { isBlocked } from '../query/discovered.ts';
import type { CompanyConfig } from './companies.ts';
import { readHn } from './discover-hn.ts';
import { readJobicy } from './discover-jobicy.ts';
import { matchBoard, passesRules, type BoardMatch } from './discover-match.ts';
import type { DiscoverSettings } from './discover-settings.ts';
import { readTargetList } from './discover-target.ts';
import {
  cut,
  type SourceItem,
  type SourceName,
  type SourceResult,
} from './discover-types.ts';
import { readWwr } from './discover-wwr.ts';

export type DiscoveryResult = {
  added: number;
  sources: Partial<Record<SourceName, SourceResult>>;
};

export type DiscoveryDeps = {
  now: () => Date; // read before each item (D10)
  fetch: typeof fetch;
  settings: DiscoverSettings;
  yaml: CompanyConfig[];
  spokenLanguages: string[];
  deadline: Date;
  skip?: SourceName[]; // retry attempt of the day: sources that already succeeded today are not read
  limit?: number; // retry attempt of the day: what is left of the daily cap
  withTransaction: <T>(db: Db, fn: (db: Db) => Promise<T>) => Promise<T>;
  probe?: (
    item: SourceItem,
    deps: { fetchFn: typeof fetch; spokenLanguages: string[] },
  ) => Promise<BoardMatch>;
};

// spec 002-more-companies B5: at most 20 companies per day, across all attempts (D7 amendment 2026-12-21).
const LIMIT = 20;
const norm = (s: string) => s.trim().toLowerCase();

type Candidate = {
  item: SourceItem;
  ats: string;
  board: string;
  open: number;
  ok: number;
};

// One per step: after a 429 the host is not asked again, and `answered` says whether the last name
// reached any server at all.
function politeFetch(fetchFn: typeof fetch) {
  const limited = new Set<string>();
  const net = { calls: 0, answers: 0 };
  const polite = (async (url: string, init?: RequestInit) => {
    const { host } = new URL(url);
    net.calls++;
    if (limited.has(host)) return new Response(null, { status: 429 });
    const response = await fetchFn(url, init);
    net.answers++;
    if (response.status === 429) limited.add(host);
    return response;
  }) as typeof fetch;
  return { polite, net };
}

// spec 002-more-companies D2, D4, D5, FR-002, FR-006, FR-007, FR-010: sources find companies only.
// Nothing here writes to postings. A failing source or probe never throws out of this function.
export async function runDiscovery(
  db: Db,
  deps: DiscoveryDeps,
): Promise<DiscoveryResult> {
  const { settings, yaml, fetch: fetchFn, spokenLanguages } = deps;
  const probe = deps.probe ?? ((item, d) => matchBoard(item, d));
  const sources: DiscoveryResult['sources'] = {};
  const skip = new Set(deps.skip ?? []);
  const at = () => deps.now().toISOString();
  const done = (s: SourceName, result: SourceResult['result']): void => {
    sources[s] = {
      at: at(),
      result,
      failedDays: result === 'failed' || result === 'missing' ? 1 : 0,
    };
  };

  // 1. Read the sources in the fixed order; one failing never stops another (FR-002).
  const items: SourceItem[] = [];
  let targetHash: string | null = null;
  let targetNames: string[] = [];
  if (skip.has('target')) {
    // read in an earlier attempt of the day
  } else if (!settings.targetPath) done('target', 'off');
  else {
    let list: ReturnType<typeof readTargetList> | null = null;
    try {
      list = readTargetList(settings.targetPath);
    } catch (error) {
      done(
        'target',
        (error as NodeJS.ErrnoException)?.code === 'ENOENT'
          ? 'missing'
          : 'failed',
      );
    }
    if (list) {
      // A DB error is not a source failure: it throws to the caller.
      const stored = await db.query<{ value: string }>(
        `SELECT value FROM discovery_meta WHERE key = 'target_hash'`,
      );
      if (stored.rows[0]?.value === list.hash) done('target', 'none');
      else {
        done('target', 'ok');
        targetHash = list.hash;
        targetNames = list.names;
        for (const name of list.names)
          items.push({
            source: 'target',
            id: norm(name),
            company: name,
            title: 'target list',
            location: '',
            remote: null,
            text: '',
            url: null,
            postedAt: null,
          });
      }
    }
  }
  const run = async (s: SourceName, read: () => Promise<SourceItem[]>) => {
    if (skip.has(s)) return;
    try {
      const got = await read();
      done(s, got.length > 0 ? 'ok' : 'none');
      items.push(...got);
    } catch {
      done(s, 'failed');
    }
  };
  await run('hn', async () => {
    const r = await readHn(fetchFn, deps.now());
    return r.status === 'ok' ? r.items : [];
  });
  await run('jobicy', () => readJobicy(fetchFn, settings));
  if (settings.wwr) await run('wwr', () => readWwr(fetchFn));
  else if (!skip.has('wwr')) done('wwr', 'off');

  // 2. Drop items already seen (FR-006).
  const seenRows = await db.query<{ source: string; item_id: string }>(
    `SELECT s.source, s.item_id FROM discovery_seen s
     JOIN unnest($1::text[], $2::text[]) AS i(source, item_id)
       ON i.source = s.source AND i.item_id = s.item_id`,
    [items.map((i) => i.source), items.map((i) => i.id)],
  );
  const seen = new Set(seenRows.rows.map((r) => `${r.source}\n${r.item_id}`));
  const markSeen = (c: Db, i: SourceItem) =>
    c.query(
      `INSERT INTO discovery_seen (source, item_id, seen_at) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [i.source, i.id, deps.now()],
    );

  // spec 002-more-companies D10 (amended 2026-12-23): target names already tried wait behind all others,
  // the longest waiting first, so a cut or repeated step goes on where the last one stopped.
  const triedRows = await db.query<{ item_id: string; seen_at: Date }>(
    `SELECT item_id, seen_at FROM discovery_seen WHERE source = 'target_tried'`,
  );
  const triedAt = new Map(
    triedRows.rows.map((r) => [r.item_id, r.seen_at.getTime()]),
  );
  const turn = (i: SourceItem) =>
    i.source === 'target' ? (triedAt.get(i.id) ?? 0) : 0;
  items.sort((a, b) => turn(a) - turn(b));
  const markTried = (i: SourceItem) =>
    db.query(
      `INSERT INTO discovery_seen (source, item_id, seen_at) VALUES ('target_tried', $1, $2)
       ON CONFLICT (source, item_id) DO UPDATE SET seen_at = EXCLUDED.seen_at`,
      [i.id, deps.now()],
    );

  // 3. Check each new item: B4 dedupe, B2 rules (not for the target list), B3 board.
  const yamlNames = new Set(yaml.map((c) => norm(c.name)));
  const yamlBoards = new Set(yaml.map((c) => `${c.ats}\n${c.board}`));
  const chosenNames = new Set<string>();
  const chosenBoards = new Set<string>();
  const candidates: Candidate[] = [];
  let targetRetry = false;
  const unreached = new Set<SourceName>();
  const { polite, net } = politeFetch(fetchFn);
  for (const [index, item] of items.entries()) {
    const key = `${item.source}\n${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // spec 002-more-companies D10: the deadline leaves the rest unseen.
    if (deps.now() >= deps.deadline) {
      for (const rest of items.slice(index))
        if (!seen.has(`${rest.source}\n${rest.id}`)) unreached.add(rest.source);
      unreached.add(item.source);
      break;
    }
    const name = norm(item.company);
    const blockedByName = async () =>
      yamlNames.has(name) ||
      chosenNames.has(name) ||
      (await isBlocked(
        db,
        { name: item.company, ats: '', board: '' },
        deps.now(),
      ));
    if (await blockedByName()) {
      await markSeen(db, item);
      continue;
    }
    if (item.source !== 'target' && !passesRules(item, spokenLanguages)) {
      await markSeen(db, item);
      continue;
    }
    let match: BoardMatch;
    Object.assign(net, { calls: 0, answers: 0 });
    try {
      match = await probe(item, { fetchFn: polite, spokenLanguages });
    } catch {
      match = { kind: 'retry' };
    }
    const offline = net.calls > 0 && net.answers === 0;
    if (item.source === 'target' && !offline) await markTried(item);
    if (match.kind === 'retry') {
      // network error: stays unseen; a target item makes the step retry the same day
      if (item.source === 'target') targetRetry = true;
      continue;
    }
    if (match.kind === 'none') {
      await markSeen(db, item);
      continue;
    }
    const boardKey = `${match.ats}\n${match.board}`;
    if (
      yamlBoards.has(boardKey) ||
      chosenBoards.has(boardKey) ||
      (await isBlocked(db, { name: item.company, ...match }, deps.now()))
    ) {
      await markSeen(db, item);
      continue;
    }
    chosenNames.add(name);
    chosenBoards.add(boardKey);
    candidates.push({ item, ...match });
  }

  // 4. Rank (B5): most ok postings, newer post, name. Add the top 20; the rest stay unseen.
  const time = (c: Candidate) => c.item.postedAt?.getTime() ?? -Infinity;
  candidates.sort(
    (a, b) =>
      b.ok - a.ok ||
      time(b) - time(a) ||
      (norm(a.item.company) < norm(b.item.company)
        ? -1
        : norm(a.item.company) > norm(b.item.company)
          ? 1
          : 0),
  );
  const top = candidates.slice(0, deps.limit ?? LIMIT);
  // spec 002-more-companies D7 (amended 2026-12-23): unanswered target probes and items the deadline cut
  // run again the same day, unless the daily limit is reached and nothing more can be added.
  if (top.length < (deps.limit ?? LIMIT)) {
    if (targetRetry) unreached.add('target');
    for (const s of unreached) {
      const r = sources[s];
      if (r) r.retry = true;
    }
  }
  for (const c of top)
    await deps.withTransaction(db, async (tx) => {
      // FR-007: only name, title, link and date are stored from the item.
      // A conflict means a dropped row older than 90 days: revive it (B4).
      await tx.query(
        `INSERT INTO discovered_companies
           (name, ats, board, source, post_title, post_url, post_date, open_postings, ok_postings, state, added_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active', $10)
         ON CONFLICT (ats, board) DO UPDATE SET
           name = EXCLUDED.name, source = EXCLUDED.source, post_title = EXCLUDED.post_title,
           post_url = EXCLUDED.post_url, post_date = EXCLUDED.post_date,
           open_postings = EXCLUDED.open_postings, ok_postings = EXCLUDED.ok_postings,
           state = 'active', added_at = EXCLUDED.added_at, ended_at = NULL, end_reason = NULL`,
        [
          cut(c.item.company),
          c.ats,
          c.board,
          c.item.source,
          cut(c.item.title),
          c.item.url,
          c.item.postedAt,
          c.open,
          c.ok,
          deps.now(),
        ],
      );
      await markSeen(tx, c.item);
    });

  // 5. FR-010: store the hash only when every name of the file is seen.
  if (targetHash) {
    const ids = [...new Set(targetNames.map(norm))];
    const { rows } = await db.query<{ seen: string; tried: string }>(
      `SELECT count(*) FILTER (WHERE source = 'target') AS seen, count(DISTINCT item_id) AS tried
       FROM discovery_seen WHERE source IN ('target', 'target_tried') AND item_id = ANY($1::text[])`,
      [ids],
    );
    Object.assign(sources.target!, {
      tried: Number(rows[0].tried),
      total: ids.length,
    });
    if (Number(rows[0].seen) === ids.length)
      await db.query(
        `INSERT INTO discovery_meta (key, value) VALUES ('target_hash', $1)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [targetHash],
      );
  }
  return { added: top.length, sources };
}

import { join } from 'node:path';
import type { Db } from '../db.ts';
import type { SourceName, SourceResult } from '../collect/discover-types.ts';
import { loadCompanies, type CompanyConfig } from '../collect/companies.ts';
import { markActiveCompanies, runFetch } from '../collect/fetch.ts';
import { dropDueCompanies } from '../collect/autodrop.ts';
import { runDiscovery } from '../collect/discover.ts';
import { readSettings } from '../collect/discover-settings.ts';
import { effectiveCompanies } from '../collect/discovered.ts';
import { embedPending } from '../enrich/embed.ts';
import { matchApplied } from '../collect/applied-match.ts';
import type { AppliedRow } from '../collect/applied-types.ts';
import { loadProfile } from '../match/profile.ts';
import { matchAll } from '../match/match.ts';
import { autoCheck } from '../match/auto-check.ts';
import { readSwitch } from '../match/auto-state.ts';
import type { ProcessRunner } from '../match/claude-runner.ts';
import { listDigestCandidates } from '../query/digest.ts';
import { listCompanyHealth, problemsOf } from '../query/health.ts';
import { countUnchecked, listOpenQuestions } from '../query/experience.ts';
import { countWindow, listWindowFit } from '../query/summary-counts.ts';
import { markAlerted } from './alerted.ts';
import { refreshApplied } from './applied-refresh.ts';
import {
  deliver,
  sendMac,
  sendTelegram,
  telegramConfig,
  type ChannelResult,
  type Channels,
  type FetchFn,
  type Runner,
} from './notify.ts';
import { planHealthLine } from './health-line.ts';
import {
  countHidden,
  discoverySummary,
  reportWindow,
  summaryOn,
} from './summary.ts';
import {
  acquireLock,
  failureAlertDue,
  readHealthState,
  readState,
  releaseLock,
  writeState,
  type DiscoveryState,
  type RunState,
} from './state.ts';
import {
  appliedNote,
  discoveryNotes,
  failureText,
  notionFooterNotes,
  scrubToken,
  summaryOnlyText,
  type FailureKind,
  type SummaryInput,
} from './text.ts';

export type RunDeps = {
  now: () => Date;
  folder: string; // state folder: state.json, run.lock, digests/
  openDb: () => Promise<Db & { end(): Promise<unknown> }>;
  withTransaction: <T>(db: Db, fn: (db: Db) => Promise<T>) => Promise<T>;
  fetch: typeof fetch;
  isAlive: (pid: number) => boolean | Promise<boolean>;
  runner: Runner;
  env: Record<string, string | undefined>;
  companiesPath: string;
  profilePath: string;
  claude: ProcessRunner; // spec 006-auto-check: the automatic check
  rubricPath: string;
};

export type RunResult =
  | { result: 'busy' }
  | { result: 'ok' | 'nothing-new' }
  | { result: 'failed'; kind: FailureKind | 'delivery' };

// a step failure with the kind it counts as (spec 001-apply-early D11)
class RunFail extends Error {
  kind: FailureKind;
  constructor(kind: FailureKind, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.kind = kind;
  }
}
const step = async <T>(kind: FailureKind, fn: () => Promise<T> | T) => {
  try {
    return await fn();
  } catch (e) {
    throw new RunFail(kind, e);
  }
};

const hhmm = (at: Date) =>
  `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;

// spec 001-apply-early D13: a manual fetch takes the same lock. On proceed the caller holds the lock and
// calls releaseLock when done. It never sends an alert.
export async function guardManualFetch(
  folder: string,
  now: Date,
  isAlive: RunDeps['isAlive'],
): Promise<{ proceed: true } | { proceed: false; reason: string }> {
  const lock = await acquireLock(folder, now, isAlive);
  if (lock.status === 'acquired') return { proceed: true };
  if (lock.status === 'busy')
    return {
      proceed: false,
      reason: 'another run is in progress (scheduled run or radar fetch)',
    };
  return {
    proceed: false,
    reason: `a run has been stuck since ${hhmm(startOf(lock.holder.startedAt, now))}`,
  };
}

const startOf = (iso: string, fallback: Date) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? fallback : d;
};

// spec 001-apply-early D7, D11, D12, D13, D14, D16, B8, FR-003, FR-004, FR-014
export async function runScheduled(deps: RunDeps): Promise<RunResult> {
  const now = deps.now();
  const tg = telegramConfig(deps.env);
  const token = tg.on ? tg.config.token : '';
  const clean = (e: unknown) =>
    // scrub before the cut: a token that crosses the cut must not leave a prefix (FR-014)
    scrubToken(
      (e instanceof Error ? e.message : String(e)).split('\n')[0]!,
      token,
    ).slice(0, 200);
  const channels: Channels = {
    runner: deps.runner,
    fetchFn: deps.fetch as unknown as FetchFn,
    telegram: tg.on ? tg.config : null,
    folder: join(deps.folder, 'digests'),
  };
  const delivery = (r: {
    mac: ChannelResult;
    telegram: ChannelResult | null;
  }): RunState['delivery'] => {
    const at = now.toISOString();
    return {
      mac: { at, error: r.mac.ok ? null : r.mac.error },
      ...(r.telegram && {
        telegram: { at, error: r.telegram.ok ? null : r.telegram.error },
      }),
    };
  };

  // A failure alert has no list to open: drop terminal-notifier's -open pair so a click opens nothing.
  const noOpenTarget =
    (runner: Runner): Runner =>
    (file, args, opts) => {
      const i = args.indexOf('-open');
      return runner(
        file,
        i < 0 ? args : args.filter((_, j) => j !== i && j !== i + 1),
        opts,
      );
    };

  // The failure alert: at most once per 6 h (D7); its time is kept only if a channel delivered it (D12).
  const fail = async (
    kind: FailureKind,
    error: unknown,
    at = now,
  ): Promise<RunResult> => {
    const state = readState(deps.folder);
    const next: RunState = {
      ...state,
      lastRunStartedAt: now.toISOString(),
      lastRunEndedAt: deps.now().toISOString(),
      lastResult: 'failed',
      failureKind: kind,
      lastError: clean(error),
    };
    if (failureAlertDue(state, now)) {
      const text = failureText(kind, at); // fixed text, no error text (D11)
      const [mac, telegram] = await Promise.all([
        sendMac(
          noOpenTarget(deps.runner),
          { title: 'job-radar: run failed', body: text },
          channels.folder,
        ),
        channels.telegram
          ? sendTelegram(
              deps.fetch as unknown as FetchFn,
              channels.telegram,
              text,
            )
          : null,
      ]);
      next.delivery = delivery({ mac, telegram });
      if (mac.ok || telegram?.ok) next.lastFailureAlertAt = now.toISOString();
    } else if (summaryOn(deps.env) && channels.telegram) {
      // spec 004-hourly-summary D10, FR-011, FR-014: not due, so Telegram gets the fixed text only.
      // A failed send is dropped. mac, lastFailureAlertAt and reportWindowEnd stay as they are.
      const sent = await sendTelegram(
        deps.fetch as unknown as FetchFn,
        channels.telegram,
        failureText(kind, at),
      );
      next.delivery = {
        ...state.delivery,
        telegram: {
          at: now.toISOString(),
          error: sent.ok ? null : sent.error,
        },
      };
    }
    writeState(deps.folder, next);
    return { result: 'failed', kind };
  };

  let lock;
  try {
    lock = await acquireLock(deps.folder, now, deps.isAlive);
  } catch (e) {
    return fail('crash', e);
  }
  if (lock.status === 'busy') return { result: 'busy' }; // B8: no fetch, no send, no state change
  // D16: alive and older than 2 h; this run does not hold the lock and must not release it
  if (lock.status === 'stuck')
    return fail('stuck', 'stuck', startOf(lock.holder.startedAt, now));

  try {
    return await body();
  } catch (e) {
    return fail(e instanceof RunFail ? e.kind : 'crash', e);
  } finally {
    releaseLock(deps.folder);
  }

  // spec 002-more-companies D7, D10, FR-001: once per local day, from 09:00; never fails the run
  async function dailyDiscovery(
    db: Db,
    yaml: CompanyConfig[],
    spokenLanguages: string[],
  ): Promise<void> {
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const before = readState(deps.folder);
    if (now.getHours() < 9) return;
    // spec 002-more-companies D7 (amended 2026-12-21): a failed source, or target probes with no answer,
    // run the step again in the next runs of the same day; sources that succeeded are not read again
    const sameDay = before.discovery?.day === today;
    const pending = (r?: SourceResult) =>
      r?.result === 'failed' || r?.result === 'missing' || r?.retry === true;
    if (sameDay && !Object.values(before.discovery!.sources).some(pending))
      return;
    const prev: DiscoveryState = before.discovery ?? {
      day: '',
      addedUnshown: 0,
      sources: {},
    };
    const skip = sameDay
      ? (Object.entries(prev.sources) as [SourceName, SourceResult][])
          .filter(([, r]) => !pending(r))
          .map(([name]) => name)
      : [];
    const addedToday = sameDay ? (prev.addedToday ?? 0) : 0;
    let next: DiscoveryState = { ...prev, day: today, addedToday }; // a failed step counts as today's step
    try {
      const start = deps.now();
      const result = await runDiscovery(db, {
        now: deps.now,
        fetch: deps.fetch,
        settings: readSettings(deps.env),
        yaml,
        spokenLanguages,
        skip,
        limit: Math.max(0, 20 - addedToday), // spec 002-more-companies B5: 20 a day over all attempts
        deadline: new Date(
          Math.min(start.getTime() + 20 * 60_000, now.getTime() + 50 * 60_000),
        ),
        withTransaction: deps.withTransaction,
      });
      const sources = { ...prev.sources };
      for (const [name, r] of Object.entries(result.sources) as [
        SourceName,
        SourceResult,
      ][]) {
        const bad = r.result === 'failed' || r.result === 'missing';
        // a source that already failed earlier today was counted once: no second failed day
        // retry marks a carried-over yesterday result (catch path) or an ok target: not counted today
        const was = prev.sources[name];
        const counted =
          sameDay &&
          (was?.result === 'failed' || was?.result === 'missing') &&
          was.retry !== true;
        sources[name] = {
          ...r,
          failedDays: !bad
            ? 0
            : counted
              ? (prev.sources[name]?.failedDays ?? 0)
              : (prev.sources[name]?.failedDays ?? 0) + r.failedDays,
        };
      }
      next = {
        day: today,
        addedUnshown: prev.addedUnshown + result.added,
        addedToday: addedToday + result.added,
        sources,
      };
    } catch {
      // SC-004: no failure alert, same run result; spec 002-more-companies D7: status shows the failure
      // a new day starts without yesterday's results: only its failed sources stay, marked retry, so the
      // next attempt reads every source and counts the failed day itself (their failedDays carry over)
      const carried = Object.fromEntries(
        Object.entries(prev.sources)
          .filter(([, r]) => r.result === 'failed' || r.result === 'missing')
          .map(([n, r]) => [n, { ...r, retry: true }]),
      );
      next = {
        ...prev,
        day: today,
        stepFailed: today,
        addedToday,
        ...(!sameDay && { sources: carried }),
      };
    }
    writeState(deps.folder, { ...readState(deps.folder), discovery: next });
  }

  async function body(): Promise<RunResult> {
    const startedAt = now.toISOString();
    const yaml = await step('config', () => {
      const list: CompanyConfig[] = loadCompanies(deps.companiesPath);
      if (list.length === 0) throw new Error('no company');
      return list;
    });
    // spec 001-apply-early D11: a missing profile is a scoring failure; fetch needs its spoken languages
    const profile = await step('scoring', () => loadProfile(deps.profilePath));
    const db = await step('database', () => deps.openDb());
    try {
      // spec 002-more-companies D8: companies.yaml plus the active discovered companies
      const companies = await step('database', () =>
        effectiveCompanies(db, yaml, now),
      );
      await step('database', async () => {
        await markActiveCompanies(db, companies);
      });
      let failed = 0;
      for (const company of companies) {
        // one transaction per company (VIII); a company's own failure is not a run failure
        const outcome = await step('database', () =>
          deps.withTransaction(db, (tx) =>
            runFetch(tx, company, deps.fetch, now, profile.spokenLanguages),
          ),
        );
        if (!outcome.ok) failed++;
      }
      if (failed === companies.length)
        throw new RunFail('all-fetches-failed', 'all fetches failed');
      // spec 002-more-companies D10: auto-drop after the fetch step, before the digest and its footer
      // an auto-drop failure must not stop the run (its transaction rolls back); fixed text, no error text
      try {
        await deps.withTransaction(db, (tx) => dropDueCompanies(tx, now));
      } catch {
        console.error('auto-drop failed; the run goes on');
      }

      await step('scoring', async () => {
        await embedPending(db);
        await matchAll(db, profile);
      });
      // spec 006-auto-check D1: after the scoring, before the Notion read; it never throws (D7)
      const autoState = await autoCheck(db, {
        folder: deps.folder,
        now: deps.now,
        startedAt: now,
        withTransaction: deps.withTransaction,
        run: deps.claude,
        env: deps.env,
        rubricPath: deps.rubricPath,
        profilePath: deps.profilePath,
        isAlive: deps.isAlive,
      });
      // spec 003-applied-filter B6, D10: one read per run, outside step(): it never fails the run;
      // this run's own rows decide, never the stored copy
      const applied = await refreshApplied(db, deps);
      const rows: AppliedRow[] = applied.status === 'ok' ? applied.rows : [];
      const listed = await step('database', () =>
        listDigestCandidates(db, profile.version, now),
      );
      // spec 003-applied-filter D5, D6, B3: hide In progress, note the rest; hidden ones stay unalerted
      const candidates = listed.flatMap((c) => {
        const m = matchApplied(c, rows);
        return m.kind === 'hide'
          ? []
          : [{ ...c, ...(m.kind === 'note' && { note: appliedNote(m) }) }];
      });
      const base: RunState = {
        ...readState(deps.folder),
        lastRunStartedAt: startedAt,
        failureKind: null,
        lastError: null,
      };
      // spec 007-radar-health D15: outside step(): it never fails the run; FR-002: after the loads and the drop
      let health: ReturnType<typeof planHealthLine> | undefined;
      try {
        health = planHealthLine(
          problemsOf(await listCompanyHealth(db, now)),
          readHealthState(base),
          now,
          tg.on,
        );
      } catch {
        console.error('health step failed; the run goes on');
      }
      const line = health?.line ?? null;
      // spec 007-radar-health D6: only a line that Telegram accepted counts as shown; after a failed step
      // nothing is added, so `base` keeps the old line state
      const healthAfter = (accepted: boolean) =>
        health && {
          health:
            accepted && line !== null ? health.ifShown : health.ifNotShown,
        };
      // spec 004-hourly-summary FR-001, FR-009: a failed build means no summary, never a failed run
      let summary: SummaryInput | undefined;
      if (summaryOn(deps.env) && tg.on) {
        try {
          const { start, end } = reportWindow(base, now);
          const notionState = applied.status;
          const [counts, fit, unchecked, uncheckedFitting] = await Promise.all([
            countWindow(db, start, end),
            listWindowFit(db, start, end),
            countUnchecked(db, now), // spec 005-experience-fit D4, D21
            countUnchecked(db, now, true),
          ]);
          summary = {
            since: start,
            companies: { ok: companies.length - failed, failed }, // D6
            counts,
            unchecked,
            uncheckedFitting,
            hidden: notionState === 'ok' ? countHidden(fit, rows) : null,
            notion: notionState,
            discovery: discoverySummary(base.discovery, now),
          };
          // spec 006-auto-check D9: a switch that is off by now gives the old summary
          if (autoState !== undefined && readSwitch(deps.folder))
            summary.auto = {
              state: autoState,
              waiting: (await listOpenQuestions(db, now)).length,
            };
        } catch {
          summary = undefined;
          console.error('hourly summary failed; the run goes on');
        }
      }
      if (candidates.length === 0) {
        // FR-003: nothing new, nothing sent (except the Telegram summary-only message below); a footer alone never triggers a digest
        const next: RunState = {
          ...base,
          lastRunEndedAt: deps.now().toISOString(),
          lastResult: 'nothing-new',
          ...healthAfter(false),
        };
        if (summary && tg.on) {
          // spec 004-hourly-summary D2, D3, D9: Telegram only; the window moves only when Telegram accepted it
          const sent = await sendTelegram(
            deps.fetch as unknown as FetchFn,
            tg.config,
            summaryOnlyText(summary, now, line),
          );
          next.delivery = {
            ...base.delivery,
            telegram: {
              at: now.toISOString(),
              error: sent.ok ? null : sent.error,
            },
          };
          if (sent.ok) next.reportWindowEnd = now.toISOString();
          Object.assign(next, healthAfter(sent.ok));
        }
        writeState(deps.folder, next);
        await dailyDiscovery(db, yaml, profile.spokenLanguages);
        return { result: 'nothing-new' };
      }

      const report = await deliver(
        channels,
        {
          now,
          postings: candidates.map(
            ({ id: _id, ats: _a, board: _b, atsJobId: _j, ...p }) => p,
          ),
        },
        line,
        [
          // spec 003-applied-filter D11: only after a failed read of this run
          ...(applied.status === 'failed'
            ? notionFooterNotes({ notion: { result: 'failed' } }) // not from state: that write may have failed
            : []),
          ...discoveryNotes(base.discovery), // spec 002-more-companies B9, FR-005
        ],
        summary,
      );
      if (report.anyDelivered) {
        // D12: every posting of the digest, also the ones behind "and K more"
        await step('database', () =>
          deps.withTransaction(db, (tx) =>
            markAlerted(
              tx,
              candidates.map((c) => c.id),
              now,
            ),
          ),
        );
      }
      writeState(deps.folder, {
        ...base,
        lastRunEndedAt: deps.now().toISOString(),
        lastResult: report.anyDelivered ? 'ok' : 'failed',
        failureKind: report.anyDelivered ? null : 'delivery',
        lastError: report.anyDelivered
          ? null
          : clean(report.mac.error ?? report.telegram?.error ?? 'delivery'),
        delivery: delivery(report),
        ...healthAfter(report.telegram?.ok ?? false),
        // spec 004-hourly-summary D4, D9: only a delivered Telegram text moves the window
        ...(summary &&
          report.telegram?.ok && { reportWindowEnd: now.toISOString() }),
        // B9: the added line shows once; only a delivered digest has shown it
        ...(report.anyDelivered &&
          base.discovery && {
            discovery: { ...base.discovery, addedUnshown: 0 },
          }),
      });
      await dailyDiscovery(db, yaml, profile.spokenLanguages);
      // shortcut: no failure alert when both channels fail (they are the alert path); the state shows it
      return report.anyDelivered
        ? { result: 'ok' }
        : { result: 'failed', kind: 'delivery' };
    } finally {
      // the run is done; a failing close must not turn ok into crash
      try {
        await db.end();
      } catch {
        // ignored: its message could carry the bot key
      }
    }
  }
}

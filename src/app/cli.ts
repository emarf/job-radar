import { existsSync } from 'node:fs';
import { releaseLock } from '../alert/state.ts';
import {
  guardFetch,
  realAlertDeps,
  releaseLockOnSignal,
  registerAlertCommands,
} from './alert-commands.ts';
import { realCheckDeps, registerCheckCommands } from './check-commands.ts';
import { registerDiscoverCommands } from './discover-commands.ts';
import { registerHealthCommands } from './health-commands.ts';
import { withTransaction } from './alert-commands.ts';
import { refreshApplied } from '../alert/applied-refresh.ts';
import { readNotionSettings } from '../collect/notion-settings.ts';
import { listAppliedRows, readAppliedCopy } from '../query/applied.ts';
import { appliedLine, appliedMarks, fetchRefreshDeps } from './new-marks.ts';
import { Command, InvalidArgumentError } from 'commander';
import { ADAPTERS } from '../collect/adapters/index.ts';
import { loadCompanies, type CompanyConfig } from '../collect/companies.ts';
import { connect } from '../db.ts';
import { embedPending } from '../enrich/embed.ts';
import { effectiveCompanies } from '../collect/discovered.ts';
import { markActiveCompanies, runFetch } from '../collect/fetch.ts';
import { probe, slugCandidates } from '../collect/probe.ts';
import {
  experienceLine,
  listNewPostings,
  parseSince,
  reasonNote,
} from '../query/new-postings.ts';
import { getExperience } from '../query/experience.ts';
import { listMatches } from '../query/matches.ts';
import { getPosting } from '../query/postings.ts';
import { matchAll } from '../match/match.ts';
import { evaluate, setLabel } from '../match/evaluate.ts';
import { search } from '../query/search.ts';
import {
  loadFacts,
  loadProfile,
  storeFacts,
  type Profile,
} from '../match/profile.ts';

// "2026-11-29": a day is enough for posting dates
const day = (date: Date) => date.toISOString().slice(0, 10);
// "  needs: Angular, Python": technologies outside the candidate's stack, so the catch shows before opening it
const needsHint = (needs: string[]) =>
  needs.length ? `  needs: ${needs.join(', ')}` : '';

// For --limit, --k and posting ids: a whole number from 1 to the Postgres integer limit. Otherwise commander
// prints the error and exits, instead of "0 results" or a stack trace from Postgres.
function positiveInt(value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 2 ** 31 - 1)
    throw new InvalidArgumentError('must be a whole number from 1');
  return n;
}

// "embedding 1200/9303 postings", rewritten in place on one line; nothing when the output goes to a file or pipe
function showProgress(done: number, pending: number) {
  if (!process.stdout.isTTY) return;
  process.stdout.write(`\rembedding ${done}/${pending} postings`);
  if (done >= pending) process.stdout.write('\n');
}

const alertDeps = realAlertDeps();
const program = new Command('radar').description(
  'Find new job postings straight from company hiring systems',
);

program
  .command('fetch')
  .description(
    'fetch every board in the companies file and store new, changed and closed postings',
  )
  .option('--companies <path>', 'companies file', 'companies.yaml')
  .option('--profile <path>', 'profile file (spoken languages)', 'profile.yaml')
  .action(async ({ companies: path, profile: profilePath }) => {
    // spec 001-apply-early D13: a manual fetch takes the run lock; it sends no alert
    if (!(await guardFetch(alertDeps))) return;
    // Ctrl-C skips the finally below; this process holds the lock, so the handler may release it
    const stopSignals = releaseLockOnSignal(alertDeps.folder);
    try {
      const yamlCompanies = readCompanies(path);
      const spokenLanguages = existsSync(profilePath)
        ? loadProfile(profilePath).spokenLanguages
        : undefined;
      if (!spokenLanguages)
        console.log(
          `${profilePath} not found: spoken languages default to English`,
        );
      const db = await connect();
      const now = new Date();
      const totals = { new: 0, changed: 0, closed: 0, failed: 0 };
      try {
        // spec 002-more-companies D8: companies.yaml plus the active discovered companies
        const companies = await effectiveCompanies(db, yamlCompanies, now);
        await markActiveCompanies(db, companies);
        for (const company of companies) {
          // one transaction per company: Ctrl-C or a crash keeps the companies already done
          await db.query('BEGIN');
          try {
            const outcome = await runFetch(
              db,
              company,
              fetch,
              now,
              spokenLanguages,
            );
            await db.query('COMMIT');
            if (outcome.ok && outcome.result) {
              const r = outcome.result;
              if (outcome.baseline) {
                console.log(
                  `✓ ${company.name}: first fetch, ${r.new} postings stored as baseline`,
                );
                continue;
              }
              console.log(
                `✓ ${company.name}: ${r.new} new, ${r.changed} changed, ${r.closed} closed`,
              );
              totals.new += r.new;
              totals.changed += r.changed;
              totals.closed += r.closed;
            } else {
              console.log(`✗ ${company.name}: ${outcome.error}`);
              totals.failed++;
            }
          } catch (error) {
            await db.query('ROLLBACK');
            throw error;
          }
        }
        console.log(
          `\n${companies.length} companies: ${totals.new} new, ${totals.changed} changed, ` +
            `${totals.closed} closed, ${totals.failed} failed`,
        );
        console.log(
          `${await embedPending(db, showProgress)} postings embedded`,
        );
        // spec 003-applied-filter FR-003: refresh the Notion copy inside the lock; no output, no alert
        await refreshApplied(
          db,
          fetchRefreshDeps({
            env: process.env,
            fetch,
            now: () => new Date(),
            folder: alertDeps.folder,
            withTransaction,
          }),
        );
      } finally {
        await db.end();
      }
    } finally {
      stopSignals();
      releaseLock(alertDeps.folder);
    }
  });

program
  .command('embed')
  .description(
    'compute vectors for open postings that have none or an outdated one',
  )
  .action(async () => {
    const db = await connect();
    try {
      const started = Date.now();
      const count = await embedPending(db, showProgress);
      console.log(
        `${count} postings embedded in ${Math.round((Date.now() - started) / 1000)} s`,
      );
    } finally {
      await db.end();
    }
  });

program
  .command('new')
  .description(
    'list postings first seen in the given window, best location matches first',
  )
  .option('--since <window>', '12h, 2d, 1w', '1d')
  .option('--all', 'also show postings whose location verdict is drop', false)
  .option('--sort <order>', 'verdict, or score (needs radar match)', 'verdict')
  .option('--profile <path>', 'profile file, for --sort score', 'profile.yaml')
  .action(async ({ since, all, sort, profile: profilePath }) => {
    if (sort !== 'verdict' && sort !== 'score') {
      console.error(`--sort must be verdict or score, got "${sort}"`);
      process.exit(1);
    }
    const version =
      sort === 'score' ? readProfile(profilePath).version : undefined;
    const db = await connect();
    try {
      const postings = await listNewPostings(
        db,
        parseSince(since, new Date()),
        all,
        version,
      );
      // spec 003-applied-filter B5, FR-012: marks from the stored copy, one read, no Notion request
      const settings = readNotionSettings(process.env);
      const marks = appliedMarks(
        postings,
        settings.on ? await listAppliedRows(db) : [],
      );
      for (const [i, p] of postings.entries()) {
        const score = version ? `${p.score?.toFixed(3) ?? '  -  '} ` : '';
        console.log(
          `${score}[${p.verdict}] ${p.company} — ${p.title} — ${p.location || 'no location'}${marks[i] && ` ${marks[i]}`}`,
        );
        console.log(
          `    #${p.id} ${p.url}${p.publishedAt ? `  published ${day(p.publishedAt)}` : ''}${reasonNote(p)}${needsHint(p.needs)}`,
        );
      }
      console.log(
        `\n${postings.length} new postings in the last ${since}${all ? '' : ' (drop hidden, --all to show)'}`,
      );
      console.log(appliedLine(settings, await readAppliedCopy(db)));
    } finally {
      await db.end();
    }
  });

program
  .command('search')
  .description('find open postings by keywords and meaning, best first')
  .argument('<query>', 'what you are looking for, e.g. "frontend react"')
  .option(
    '--since <window>',
    'only postings first seen in this window: 12h, 2d, 1w',
  )
  .option('--all', 'also show postings whose location verdict is drop', false)
  .option('--limit <n>', 'how many results', positiveInt, 20)
  .action(async (query: string, { since, all, limit }) => {
    const db = await connect();
    try {
      const hits = await search(
        db,
        query,
        {
          since: since ? parseSince(since, new Date()) : undefined,
          includeDropped: all,
        },
        limit,
      );
      for (const h of hits) {
        console.log(
          `[${h.verdict}] ${h.company} — ${h.title} — ${h.location || 'no location'}`,
        );
        console.log(`    #${h.postingId} ${h.url}`);
      }
      console.log(
        `\n${hits.length} results${all ? '' : ' (drop hidden, --all to show)'}`,
      );
    } finally {
      await db.end();
    }
  });

program
  .command('match')
  .description(
    'score open postings against the target role in the profile and list the best ones',
  )
  .option('--since <window>', 'only score postings first seen in this window')
  .option('--limit <n>', 'how many to list', positiveInt, 20)
  .option('--profile <path>', 'profile file', 'profile.yaml')
  .action(async ({ since, limit, profile: profilePath }) => {
    const profile = readProfile(profilePath);
    const sinceDate = since ? parseSince(since, new Date()) : undefined;
    const db = await connect();
    try {
      const scored = await matchAll(db, profile, sinceDate);
      const items = await listMatches(db, {
        version: profile.version,
        since: sinceDate,
        limit,
      });
      for (const m of items) {
        console.log(
          `${m.score.toFixed(3)} [${m.verdict}] ${m.company} — ${m.title} — ${m.location || 'no location'}`,
        );
        console.log(
          `    #${m.postingId} ${m.url}${m.publishedAt ? `  published ${day(m.publishedAt)}` : ''}${needsHint(m.needs)}`,
        );
        console.log(
          `    evidence: ${m.topFacts.map((f) => `#${f.id} ${f.heading}`).join('; ')}`,
        );
      }
      console.log(
        `\n${scored} postings scored for profile version ${profile.version} against "${profile.target}"`,
      );
    } finally {
      await db.end();
    }
  });

program
  .command('show')
  .description('print one posting with its full text')
  .argument(
    '<id>',
    'posting id, the #number in radar new, search and match',
    positiveInt,
  )
  .action(async (postingId: number) => {
    const db = await connect();
    try {
      const p = await getPosting(db, postingId);
      if (!p) {
        console.error(`no posting #${postingId}`);
        process.exitCode = 1;
        return;
      }
      console.log(`#${p.id} ${p.company} — ${p.title}`);
      console.log(
        `${p.location || 'no location'} · [${p.verdict}] ${p.reason}${needsHint(p.needs)}`,
      );
      const experience = await getExperience(db, postingId);
      if (experience) console.log(experienceLine(experience));
      if (p.department || p.salary)
        console.log([p.department, p.salary].filter(Boolean).join(' · '));
      console.log(
        [
          p.publishedAt && `published ${day(p.publishedAt)}`,
          `first seen ${day(p.firstSeenAt)}`,
          p.closedAt && `closed ${day(p.closedAt)}`,
        ]
          .filter(Boolean)
          .join(', '),
      );
      console.log(`${p.url}\n\n${p.description}`);
    } finally {
      await db.end();
    }
  });

program
  .command('label')
  .description('mark a posting as a fit or not, for radar eval')
  .argument(
    '<id>',
    'posting id, the #number in radar new, search and match',
    positiveInt,
  )
  .argument('<label>', 'fit or no')
  .option('--note <text>', 'why, in a few words')
  .action(async (id: number, label: string, { note }) => {
    if (label !== 'fit' && label !== 'no') {
      console.error(`label must be fit or no, got "${label}"`);
      process.exit(1);
    }
    const db = await connect();
    try {
      await setLabel(db, id, label, note ?? null);
      console.log(`#${id} labeled ${label}`);
    } catch (error) {
      // 23503: the posting id does not exist (foreign key)
      if ((error as { code?: string }).code !== '23503') throw error;
      console.error(`no posting #${id}`);
      process.exitCode = 1;
    } finally {
      await db.end();
    }
  });

program
  .command('eval')
  .description('measure how well radar match ranks your labeled postings')
  .option(
    '--k <n>',
    'how many top labeled postings to look at',
    positiveInt,
    10,
  )
  .option('--since <window>', 'only labels set in this window: 12h, 2d, 1w')
  .option('--profile <path>', 'profile file', 'profile.yaml')
  .action(async ({ k, since, profile: profilePath }) => {
    const { version, target } = readProfile(profilePath);
    const sinceDate = since ? parseSince(since, new Date()) : undefined;
    const db = await connect();
    try {
      const e = await evaluate(db, version, k, sinceDate);
      const pct = (x: number) => `${Math.round(x * 100)}%`;
      console.log(`profile ${version}, target "${target}"`);
      console.log(
        `${e.labeled} labels${since ? ` since ${since}` : ''}: ${e.labeled - e.unscored} scored (${e.fits} fit), ${e.unscored} not scored (closed, drop or run radar match)`,
      );
      console.log(
        `precision@${k}: ${pct(e.precision)}  (random order would give ${pct(e.baseRate)})`,
      );
      console.log(
        `recall@${k}:    ${pct(e.recall)}  of your fits are in the top ${k}`,
      );
    } finally {
      await db.end();
    }
  });

program
  .command('facts')
  .description(
    'read the fact sources from the profile, store the facts with vectors and list them',
  )
  .option('--profile <path>', 'profile file', 'profile.yaml')
  .action(async ({ profile: profilePath }) => {
    const profile = readProfile(profilePath);
    const { facts, skipped } = loadFacts(profile);
    const db = await connect();
    try {
      await db.query('BEGIN');
      const stored = await storeFacts(db, facts, profile.version);
      await db.query('COMMIT');
      for (const [i, f] of stored.entries()) {
        const gap = f.kind === 'gap' ? ' [gap]' : '';
        console.log(`#${f.id}${gap} ${f.heading}  (${facts[i].sourceFile})`);
        console.log(`    ${facts[i].text.replace(/\s+/g, ' ').slice(0, 140)}…`);
      }
      for (const s of skipped)
        console.log(
          `✗ skipped "${s.heading}" (${s.sourceFile}): mentions "${s.marker}"`,
        );
      console.log(
        `\n${stored.length} facts stored for profile version ${profile.version}, ${skipped.length} skipped as private`,
      );
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      await db.end();
    }
  });

registerAlertCommands(program, alertDeps);
registerCheckCommands(program, realCheckDeps());
registerDiscoverCommands(program, {
  now: () => new Date(),
  openDb: connect,
  withTransaction,
  log: console.log,
  error: console.error,
  setExitCode: (code) => {
    process.exitCode = code;
  },
});

registerHealthCommands(program, {
  now: () => new Date(),
  openDb: connect,
  log: console.log,
  error: console.error,
  setExitCode: (code) => {
    process.exitCode = code;
  },
});

const companiesCommand = program
  .command('companies')
  .description('work with the companies file');

companiesCommand
  .command('check')
  .description(
    'fetch each board once and report how many postings it returns, without saving',
  )
  .option('--companies <path>', 'companies file', 'companies.yaml')
  .action(async ({ companies: path }) => {
    let failed = 0;
    for (const c of readCompanies(path)) {
      try {
        const postings = await ADAPTERS[c.ats](c.board, fetch);
        const warning =
          postings.length === 0 ? '  ← empty board, check the slug' : '';
        console.log(
          `✓ ${c.name} (${c.ats}/${c.board}): ${postings.length} postings${warning}`,
        );
      } catch (error) {
        failed++;
        console.log(
          `✗ ${c.name} (${c.ats}/${c.board}): ${error instanceof Error ? error.message : error}`,
        );
      }
    }
    if (failed) process.exitCode = 1;
  });

companiesCommand
  .command('probe')
  .description(
    'find which ATS a company uses by trying its name as a board on each one; prints companies.yaml entries',
  )
  .argument('<names...>', 'company names, e.g. "CD Projekt RED" Spacelift')
  .action(async (names: string[]) => {
    for (const name of names) {
      const hits = await probe(name, fetch);
      if (hits.length === 0) {
        console.log(
          `# ${name}: no board found (tried ${slugCandidates(name).join(', ')}); check its careers page`,
        );
        continue;
      }
      if (hits.length > 1)
        console.log(
          `# ${name}: ${hits.length} boards found, keep the one that is really theirs`,
        );
      for (const hit of hits)
        console.log(
          `- name: ${name}\n  ats: ${hit.ats}\n  board: ${hit.board} # ${hit.postings} postings`,
        );
    }
  });

function readCompanies(path: string): CompanyConfig[] {
  if (!existsSync(path)) {
    console.error(
      `${path} not found. Copy companies.example.yaml to companies.yaml and edit it.`,
    );
    process.exit(1);
  }
  return loadCompanies(path);
}

function readProfile(path: string): Profile {
  if (!existsSync(path)) {
    console.error(
      `${path} not found. Copy profile.example.yaml to profile.yaml and edit it.`,
    );
    process.exit(1);
  }
  return loadProfile(path);
}

await program.parseAsync();

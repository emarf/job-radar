import { existsSync } from 'node:fs';
import { Command } from 'commander';
import { ADAPTERS } from '../collect/adapters/index.ts';
import { loadCompanies, type CompanyConfig } from '../collect/companies.ts';
import { connect } from '../db.ts';
import { embedPending } from '../enrich/embed.ts';
import { markActiveCompanies, runFetch } from '../collect/fetch.ts';
import { listNewPostings, parseSince } from '../query/new-postings.ts';
import { search } from '../query/search.ts';

const program = new Command('radar').description(
  'Find new job postings straight from company hiring systems',
);

program
  .command('fetch')
  .description(
    'fetch every board in the companies file and store new, changed and closed postings',
  )
  .option('--companies <path>', 'companies file', 'companies.yaml')
  .action(async ({ companies: path }) => {
    const companies = readCompanies(path);
    const db = await connect();
    const now = new Date();
    const totals = { new: 0, changed: 0, closed: 0, failed: 0 };
    try {
      await markActiveCompanies(db, companies);
      for (const company of companies) {
        // one transaction per company: Ctrl-C or a crash keeps the companies already done
        await db.query('BEGIN');
        try {
          const [outcome] = await runFetch(db, [company], fetch, now);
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
      console.log(`${await embedPending(db)} postings embedded`);
    } finally {
      await db.end();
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
      const count = await embedPending(db);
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
  .action(async ({ since, all }) => {
    const db = await connect();
    try {
      const postings = await listNewPostings(
        db,
        parseSince(since, new Date()),
        all,
      );
      for (const p of postings) {
        console.log(
          `[${p.verdict}] ${p.company} — ${p.title} — ${p.location || 'no location'}`,
        );
        console.log(
          `    #${p.id} ${p.url}${p.verdict === 'ok' ? '' : `  (${p.reason})`}`,
        );
      }
      console.log(
        `\n${postings.length} new postings in the last ${since}${all ? '' : ' (drop hidden, --all to show)'}`,
      );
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
  .option('--limit <n>', 'how many results', '20')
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
        Number(limit),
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
  .command('companies')
  .description('work with the companies file')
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

function readCompanies(path: string): CompanyConfig[] {
  if (!existsSync(path)) {
    console.error(
      `${path} not found. Copy companies.example.yaml to companies.yaml and edit it.`,
    );
    process.exit(1);
  }
  return loadCompanies(path);
}

await program.parseAsync();

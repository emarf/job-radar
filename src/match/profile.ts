import type { Db } from '../db.ts';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { EMBED_MODEL, embedTexts } from '../enrich/embed.ts';

// Where facts come from: one markdown file, optionally one `## section` of it.
// h3: every `### heading` is a fact; whole: the section is one fact.
export type FactSource = {
  path: string;
  section: string | null;
  split: 'h3' | 'whole';
};

export type Profile = {
  version: string;
  spokenLanguages: string[];
  // the role the candidate wants, in one line; postings are scored by how close they are to it
  target: string;
  factSources: FactSource[];
  // headings of facts that describe what the candidate lacks; they never count as evidence of a fit
  gaps: string[];
};

export type FactKind = 'strength' | 'gap';

export type Fact = {
  sourceFile: string;
  heading: string;
  text: string;
  kind: FactKind;
};

export type SkippedFact = {
  sourceFile: string;
  heading: string;
  marker: string;
};

// Words that mark private notes (pay, contract terms, residence status). A fact containing one is never
// stored. Whole words only: "payments" or "B2B SaaS" in an achievement are not private.
// "contract" is not a marker: in an engineer's evidence it is usually an API contract. Contract notes are caught
// by their money and form words (PLN, zł, ZUS, UoP, paid). shortcut: a word list; `radar facts` lists what it
// skipped, so add a word when a private note gets through.
export const PRIVATE_MARKERS = [
  'salary',
  'salaries',
  'pay',
  'paid',
  'wage',
  'wages',
  'compensation',
  'pln',
  'zł',
  'eur',
  'zus',
  'uop',
  'residence',
  'permit',
  'visa',
  'karta',
];
// \b only knows ASCII letters and never matches after "ł", so word edges are Unicode lookarounds (as in location.ts)
const PRIVATE = new RegExp(
  `(?<!\\p{L})(${PRIVATE_MARKERS.join('|')})(?!\\p{L})`,
  'iu',
);

export function privateMarker(text: string): string | null {
  return PRIVATE.exec(text)?.[1].toLowerCase() ?? null;
}

// profile.yaml is personal (gitignored); see profile.example.yaml. Relative fact paths are read from
// the profile file's folder, and ~ means the home folder.
export function loadProfile(profilePath: string): Profile {
  const data = parse(readFileSync(profilePath, 'utf8'));
  if (typeof data?.version !== 'string' || !data.version)
    throw new Error(`${profilePath}: missing version`);
  if (
    !Array.isArray(data.spokenLanguages) ||
    !data.spokenLanguages.every((l: unknown) => typeof l === 'string')
  )
    throw new Error(
      `${profilePath}: spokenLanguages must be a list of languages`,
    );
  if (typeof data.target !== 'string' || !data.target.trim())
    throw new Error(
      `${profilePath}: missing target (the role you want, in one line)`,
    );
  const gaps = data.gaps ?? [];
  if (
    !Array.isArray(gaps) ||
    !gaps.every((g: unknown) => typeof g === 'string')
  )
    throw new Error(`${profilePath}: gaps must be a list of fact headings`);
  if (!Array.isArray(data.factSources) || data.factSources.length === 0)
    throw new Error(`${profilePath}: factSources must list at least one file`);

  const baseDir = path.dirname(profilePath);
  const factSources = data.factSources.map((s: any, i: number): FactSource => {
    if (typeof s?.path !== 'string')
      throw new Error(`${profilePath}: factSources[${i}] has no path`);
    if (s.split !== 'h3' && s.split !== 'whole')
      throw new Error(
        `${profilePath}: factSources[${i}].split must be h3 or whole`,
      );
    if (s.split === 'whole' && typeof s.section !== 'string')
      throw new Error(
        `${profilePath}: factSources[${i}] with split whole needs a section`,
      );
    const file = s.path.replace(/^~(?=\/)/, homedir());
    return {
      path: path.resolve(baseDir, file),
      section: typeof s.section === 'string' ? s.section : null,
      split: s.split,
    };
  });
  return {
    version: data.version,
    spokenLanguages: data.spokenLanguages,
    target: data.target.trim(),
    factSources,
    gaps,
  };
}

// Reads every source and cuts it into facts; facts with a private marker are returned as skipped instead.
// A fact whose heading is listed under gaps is a gap, every other one a strength.
export function loadFacts(profile: Profile): {
  facts: Fact[];
  skipped: SkippedFact[];
} {
  const facts: Fact[] = [];
  const skipped: SkippedFact[] = [];
  for (const source of profile.factSources) {
    const sourceFile = path.basename(source.path);
    for (const fact of splitMarkdown(
      readFileSync(source.path, 'utf8'),
      source,
    )) {
      const marker = privateMarker(`${fact.heading}\n${fact.text}`);
      if (marker) skipped.push({ sourceFile, heading: fact.heading, marker });
      else
        facts.push({
          sourceFile,
          ...fact,
          kind: profile.gaps.includes(fact.heading) ? 'gap' : 'strength',
        });
    }
  }
  // a typo in gaps would silently count that gap as a strength
  for (const gap of profile.gaps)
    if (!facts.some((f) => f.heading === gap))
      throw new Error(`gap "${gap}" matches no fact heading`);
  return { facts, skipped };
}

export function splitMarkdown(
  markdown: string,
  source: Pick<FactSource, 'section' | 'split'>,
): { heading: string; text: string }[] {
  const body = source.section
    ? sectionBody(markdown, source.section)
    : markdown;
  if (source.split === 'whole')
    return [{ heading: source.section!, text: body.trim() }];

  // Each `### ` line starts a fact; a `## ` or `# ` line ends it (text before the first ### is skipped).
  const out: { heading: string; lines: string[] }[] = [];
  let current: { heading: string; lines: string[] } | null = null;
  for (const line of body.split('\n')) {
    if (line.startsWith('### ')) {
      current = { heading: line.slice(4).trim(), lines: [] };
      out.push(current);
    } else if (/^#{1,2} /.test(line)) {
      current = null;
    } else {
      current?.lines.push(line);
    }
  }
  return out.map((f) => ({
    heading: f.heading,
    text: f.lines.join('\n').trim(),
  }));
}

// The lines under `## name`, up to the next `## ` or `# ` heading.
function sectionBody(markdown: string, name: string): string {
  const lines = markdown.split('\n');
  const start = lines.findIndex((l) => l.trim() === `## ${name}`);
  if (start === -1) throw new Error(`section "## ${name}" not found`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#{1,2} /.test(l));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n');
}

// Replaces the facts of this profile version with the given ones and stores their vectors.
// The version's scores go too: they point at the old fact ids (radar match makes new ones).
export async function storeFacts(
  db: Db,
  facts: Fact[],
  version: string,
): Promise<{ id: number; heading: string; kind: FactKind }[]> {
  await db.query('DELETE FROM matches WHERE profile_version = $1', [version]);
  await db.query('DELETE FROM profile_facts WHERE version = $1', [version]);
  const vectors = await embedTexts(facts.map((f) => `${f.heading}\n${f.text}`));
  const stored: { id: number; heading: string; kind: FactKind }[] = [];
  for (const [i, fact] of facts.entries()) {
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO profile_facts (version, source_file, heading, text, kind, embedding, model)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [
        version,
        fact.sourceFile,
        fact.heading,
        fact.text,
        fact.kind,
        JSON.stringify(vectors[i]),
        EMBED_MODEL,
      ],
    );
    stored.push({ id: rows[0].id, heading: fact.heading, kind: fact.kind });
  }
  return stored;
}

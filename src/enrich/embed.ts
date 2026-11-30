import type { Db } from '../db.ts';
import {
  pipeline,
  type FeatureExtractionPipeline,
} from '@huggingface/transformers';

export const EMBED_MODEL = 'Xenova/bge-small-en-v1.5';
export const EMBED_DIM = 384;
const BATCH = 32;

// Loaded once per process; the first call downloads the model (~35 MB) into the local cache.
let extractor: Promise<FeatureExtractionPipeline> | undefined;

// Each text → a vector of 384 numbers with length 1, so cosine similarity is just a dot product.
export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  // a failed load (offline, no cache) is forgotten, so the next call tries again
  extractor ??= pipeline('feature-extraction', EMBED_MODEL).catch((error) => {
    extractor = undefined;
    throw error;
  });
  const output = await (
    await extractor
  )(texts, {
    pooling: 'cls', // BGE models are trained to put the meaning into the first ([CLS]) token
    normalize: true,
  });
  return output.tolist() as number[][];
}

// BGE models expect this prefix on short search queries (not on the documents they are compared with)
const QUERY_PREFIX =
  'Represent this sentence for searching relevant passages: ';

// A short text that postings are compared with: a search query or the candidate's target role
export async function embedQuery(text: string): Promise<number[]> {
  const [vector] = await embedTexts([QUERY_PREFIX + text]);
  return vector;
}

// A sentence repeated across at least this many different job titles of one company is
// company boilerplate (about us, benefits, EEO), not a description of the role.
const BOILERPLATE_MIN_TITLES = 3;

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Counts distinct titles, not postings: copies of one role posted per city share their whole
// text, and counting them as separate postings would wipe the role description itself.
export function companyBoilerplate(
  postings: { title: string; description: string }[],
): Set<string> {
  const titlesBySentence = new Map<string, Set<string>>();
  for (const p of postings) {
    const title = p.title.trim().toLowerCase();
    for (const sentence of sentences(p.description)) {
      const titles = titlesBySentence.get(sentence) ?? new Set<string>();
      titles.add(title);
      titlesBySentence.set(sentence, titles);
    }
  }
  return new Set(
    [...titlesBySentence]
      .filter(([, titles]) => titles.size >= BOILERPLATE_MIN_TITLES)
      .map(([sentence]) => sentence),
  );
}

// What the model sees: the title and the start of the description without company boilerplate.
export function textForEmbedding(
  title: string,
  description: string,
  boilerplate: Set<string>,
): string {
  const role = sentences(description)
    .filter((s) => !boilerplate.has(s))
    .join(' ');
  return `${title}\n${(role || description).slice(0, 2000)}`;
}

// Open postings with no vector yet, or one made from older text or another model
const PENDING = `
  FROM postings p
  LEFT JOIN posting_embeddings e ON e.posting_id = p.id
  WHERE p.closed_at IS NULL
    AND (e.posting_id IS NULL OR e.content_hash <> p.content_hash OR e.model <> $1)`;

// Embeds the pending postings in batches and returns how many. onBatch hears after each batch how many are
// done out of how many were pending at the start: a first fetch of many companies takes minutes.
// shortcut: a vector is not redone when only the company's boilerplate set changes; fine while
// boilerplate is stable, re-embed everything (DELETE FROM posting_embeddings) if it drifts.
export async function embedPending(
  db: Db,
  onBatch?: (done: number, pending: number) => void,
): Promise<number> {
  const boilerplateByCompany = new Map<number, Set<string>>();
  let total = 0;
  const { rows: counted } = await db.query<{ pending: number }>(
    `SELECT count(*)::int AS pending ${PENDING}`,
    [EMBED_MODEL],
  );
  const pending = counted[0].pending;
  for (;;) {
    const { rows } = await db.query<{
      id: number;
      company_id: number;
      title: string;
      description_text: string;
      content_hash: string;
    }>(
      `SELECT p.id, p.company_id, p.title, p.description_text, p.content_hash
       ${PENDING}
       ORDER BY p.company_id, p.id
       LIMIT $2`,
      [EMBED_MODEL, BATCH],
    );
    if (rows.length === 0) return total;

    for (const companyId of new Set(rows.map((r) => r.company_id))) {
      if (boilerplateByCompany.has(companyId)) continue;
      const { rows: all } = await db.query<{
        title: string;
        description: string;
      }>(
        `SELECT title, description_text AS description FROM postings
         WHERE company_id = $1 AND closed_at IS NULL`,
        [companyId],
      );
      boilerplateByCompany.set(companyId, companyBoilerplate(all));
    }

    const vectors = await embedTexts(
      rows.map((r) =>
        textForEmbedding(
          r.title,
          r.description_text,
          boilerplateByCompany.get(r.company_id)!,
        ),
      ),
    );
    for (const [i, row] of rows.entries()) {
      await db.query(
        `INSERT INTO posting_embeddings (posting_id, embedding, model, content_hash)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (posting_id) DO UPDATE
           SET embedding = EXCLUDED.embedding, model = EXCLUDED.model,
               content_hash = EXCLUDED.content_hash`,
        // pgvector reads the text form "[0.1,0.2,...]", which is exactly what JSON.stringify gives
        [row.id, JSON.stringify(vectors[i]), EMBED_MODEL, row.content_hash],
      );
    }
    total += rows.length;
    onBatch?.(total, pending);
  }
}

import type { Db } from '../db.ts';

export type PostingSummary = {
  id: number;
  company: string;
  title: string;
  location: string;
  verdict: string;
  url: string;
  firstSeenAt: Date;
};

// Where the previous page ended. The timestamp stays Postgres text: a JS Date would cut
// microseconds and could skip rows.
export type PageEnd = { firstSeenAt: string; id: number };

export type ListFilters = { since?: Date; includeDropped?: boolean };

// Open postings of active companies, newest first, one page after `after`. Keyset pagination:
// "rows after the last one I saw", not OFFSET, so postings arriving between pages never cause
// repeats or gaps.
export async function listPostings(
  db: Db,
  filters: ListFilters,
  limit: number,
  after?: PageEnd,
): Promise<{ items: PostingSummary[]; next: PageEnd | null }> {
  const { rows } = await db.query<PostingSummary & { pageTs: string }>(
    `SELECT p.id, c.name AS company, p.title, p.location,
            p.location_verdict AS verdict, p.url, p.first_seen_at AS "firstSeenAt",
            p.first_seen_at::text AS "pageTs"
     FROM postings p JOIN companies c ON c.id = p.company_id
     WHERE p.closed_at IS NULL AND c.active
       AND ($1::timestamptz IS NULL OR p.first_seen_at >= $1)
       AND ($2 OR p.location_verdict <> 'drop')
       AND ($3::timestamptz IS NULL OR (p.first_seen_at, p.id) < ($3, $4))
     ORDER BY p.first_seen_at DESC, p.id DESC
     LIMIT $5`,
    // one extra row tells whether another page exists
    [
      filters.since ?? null,
      filters.includeDropped ?? false,
      after?.firstSeenAt ?? null,
      after?.id ?? null,
      limit + 1,
    ],
  );
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(({ pageTs, ...item }) => item),
    next:
      rows.length > limit && last
        ? { firstSeenAt: last.pageTs, id: last.id }
        : null,
  };
}

// One posting with its full text, open or closed; undefined if the id does not exist.
export async function getPosting(db: Db, id: number) {
  const { rows } = await db.query<
    PostingSummary & {
      reason: string;
      description: string;
      salary: string | null;
      department: string | null;
      publishedAt: Date | null;
      closedAt: Date | null;
    }
  >(
    `SELECT p.id, c.name AS company, p.title, p.location,
            p.location_verdict AS verdict, p.location_reason AS reason, p.url,
            p.description_text AS description, p.salary_text AS salary, p.department,
            p.first_seen_at AS "firstSeenAt", p.published_at AS "publishedAt", p.closed_at AS "closedAt"
     FROM postings p JOIN companies c ON c.id = p.company_id
     WHERE p.id = $1`,
    [id],
  );
  return rows.at(0); // typed as maybe undefined, so callers must handle a missing id
}

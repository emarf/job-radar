import { htmlToText, type Posting } from '../posting.ts';
import { getJson } from './http.ts';

// The board is the career site's host: "career.teamtailor.com", or a custom one like "jobs.example.com".
// Every Teamtailor career site serves its open jobs as a JSON Feed at /jobs.json.
export const url = (board: string) => `https://${board}/jobs.json`;

// Only the fields we need; the feed returns more. Checked against test/fixtures/teamtailor.json.
export type TeamtailorFeed = { items: TeamtailorItem[] };

export type TeamtailorItem = {
  id: string; // uuid
  title: string;
  url: string;
  date_published: string | null; // ISO 8601
  content_html: string;
  // schema.org JobPosting, as for search engines
  _jobposting?: {
    identifier?: { value: string };
    jobLocationType?: string; // "TELECOMMUTE" for remote jobs
    jobLocation?: {
      address: {
        addressLocality?: string;
        addressRegion?: string;
        addressCountry?: string;
      };
    }[];
  };
};

export async function fetchBoard(
  board: string,
  fetchFn: typeof fetch,
): Promise<Posting[]> {
  return parse(await getJson(url(board), fetchFn));
}

export function parse(data: unknown): Posting[] {
  const { items } = data as TeamtailorFeed;
  return items.map((item) => {
    const job = item._jobposting;
    const places = (job?.jobLocation ?? []).map(({ address: a }) =>
      [a.addressLocality, a.addressRegion ?? a.addressCountry]
        .filter(Boolean)
        .join(', '),
    );
    return {
      atsJobId: job?.identifier?.value ?? item.id,
      title: item.title.trim(),
      location: places.join('; '),
      remote: job?.jobLocationType === 'TELECOMMUTE' ? true : null,
      department: null,
      url: item.url,
      descriptionText: htmlToText(item.content_html),
      salaryText: null,
      publishedAt: item.date_published ? new Date(item.date_published) : null,
    };
  });
}

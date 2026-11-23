import { decodeHTML } from 'entities';
import { htmlToText, type Posting } from '../posting.ts';
import { getJson } from './http.ts';

export const url = (board: string) =>
  `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`;

// Only the fields we need; the API returns more. Checked against test/fixtures/greenhouse.json.
export type GreenhouseResponse = { jobs: GreenhouseJob[] };

export type GreenhouseJob = {
  id: number;
  title: string; // may have leading/trailing spaces
  location: { name: string } | null;
  departments: { id: number; name: string }[];
  offices: { id: number; name: string; location: string | null }[];
  absolute_url: string;
  content: string; // HTML escaped twice: "&lt;div&gt;", decode before stripping tags
  first_published: string | null; // ISO 8601 with offset, "2026-08-10T05:08:25-04:00"
  updated_at: string;
};

export async function fetchBoard(
  board: string,
  fetchFn: typeof fetch,
): Promise<Posting[]> {
  return parse(await getJson(url(board), fetchFn));
}

export function parse(data: unknown): Posting[] {
  const { jobs } = data as GreenhouseResponse;
  return jobs.map((job) => ({
    atsJobId: String(job.id),
    title: job.title.trim(),
    location: job.location?.name ?? '',
    remote: null, // no field for it; the location rules (Task 5) read "Remote" from the text
    department: job.departments[0]?.name ?? null,
    url: job.absolute_url,
    descriptionText: htmlToText(decodeHTML(job.content)), // decode first: the tags arrive escaped
    salaryText: null,
    publishedAt: job.first_published ? new Date(job.first_published) : null,
  }));
}

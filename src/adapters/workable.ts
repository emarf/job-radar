import { htmlToText, type Posting } from '../posting.ts';
import { getJson } from './http.ts';

export const url = (board: string) =>
  `https://apply.workable.com/api/v1/widget/accounts/${board}?details=true`;

// Only the fields we need; the API returns more. Checked against test/fixtures/workable.json.
export type WorkableResponse = { name: string; jobs: WorkableJob[] };

export type WorkableJob = {
  shortcode: string; // the job id, "C32BE65B0A"
  title: string;
  telecommuting: boolean; // true = remote
  department: string | null;
  url: string;
  city: string | null;
  state: string | null;
  country: string | null;
  locations: {
    city: string | null;
    region: string | null;
    country: string | null;
    countryCode: string | null;
  }[];
  description: string; // HTML, present only with ?details=true
  published_on: string | null; // a date only, "2025-10-21"
};

export async function fetchBoard(
  board: string,
  fetchFn: typeof fetch,
): Promise<Posting[]> {
  return parse(await getJson(url(board), fetchFn));
}

export function parse(data: unknown): Posting[] {
  const { jobs } = data as WorkableResponse;
  return jobs.map((job) => ({
    atsJobId: job.shortcode,
    title: job.title.trim(),
    location: [job.city, job.state, job.country].filter(Boolean).join(', '),
    remote: job.telecommuting,
    department: job.department || null,
    url: job.url,
    descriptionText: htmlToText(job.description),
    salaryText: null,
    publishedAt: job.published_on ? new Date(job.published_on) : null,
  }));
}

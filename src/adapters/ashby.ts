import { htmlToText, type Posting } from '../posting.ts';
import { getJson } from './http.ts';

export const url = (board: string) =>
  `https://api.ashbyhq.com/posting-api/job-board/${board}?includeCompensation=true`;

// Only the fields we need; the API returns more. Checked against test/fixtures/ashby.json.
export type AshbyResponse = { jobs: AshbyJob[] };

export type AshbyJob = {
  id: string; // uuid
  title: string;
  location: string;
  secondaryLocations: { location: string }[];
  isRemote: boolean;
  workplaceType?: 'OnSite' | 'Hybrid' | 'Remote' | null;
  department: string | null;
  team: string | null;
  isListed: boolean;
  jobUrl: string;
  descriptionHtml: string;
  descriptionPlain: string;
  publishedAt: string; // ISO 8601, "2026-01-20T21:47:19.654+00:00"
  compensation?: { compensationTierSummary: string | null }; // "$184.8K – $374.9K • Offers Equity"
};

export async function fetchBoard(
  board: string,
  fetchFn: typeof fetch,
): Promise<Posting[]> {
  return parse(await getJson(url(board), fetchFn));
}

export function parse(data: unknown): Posting[] {
  const { jobs } = data as AshbyResponse;
  return jobs
    .filter((job) => job.isListed)
    .map((job) => ({
      atsJobId: job.id,
      title: job.title.trim(),
      location: [
        job.location,
        ...job.secondaryLocations.map((l) => l.location),
      ].join(' / '),
      remote: toRemote(job),
      department: job.department ?? job.team,
      url: job.jobUrl,
      descriptionText: htmlToText(job.descriptionHtml),
      salaryText: job.compensation?.compensationTierSummary ?? null,
      publishedAt: new Date(job.publishedAt),
    }));
}

// workplaceType is the precise field; isRemote is true even for some hybrid roles
function toRemote(job: AshbyJob): boolean {
  if (job.workplaceType) return job.workplaceType === 'Remote';
  return job.isRemote;
}

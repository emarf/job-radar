import { getJson } from './adapters/http.ts';
import { htmlToText } from './posting.ts';
import type { DiscoverSettings } from './discover-settings.ts';
import { cut, type SourceItem } from './discover-types.ts';

// spec 002-more-companies R2, B1, B10: one request per fixed keyword, merged by id.
// The unified endpoint replaces the v2 one (v2 answers with a migration notice).
export async function readJobicy(
  fetchFn: typeof fetch,
  settings: Pick<DiscoverSettings, 'keywords' | 'jobicyRegion'>,
): Promise<SourceItem[]> {
  const byId = new Map<string, SourceItem>();
  for (const tag of settings.keywords) {
    const url = `https://jobicy.com/api/jobs?count=50&geo=${encodeURIComponent(settings.jobicyRegion)}&tag=${encodeURIComponent(tag)}`;
    const jobs = ((await getJson(url, fetchFn)) as { jobs?: unknown }).jobs;
    if (!Array.isArray(jobs)) throw new Error('Jobicy: unexpected answer');
    for (const j of jobs as Record<string, unknown>[]) {
      const id = String(j.id);
      if (byId.has(id) || typeof j.companyName !== 'string') continue;
      const url = typeof j.url === 'string' ? j.url : '';
      byId.set(id, {
        source: 'jobicy',
        id,
        company: cut(j.companyName),
        title: cut(String(j.jobTitle ?? '')),
        location: htmlToText(String(j.jobGeo ?? '')),
        remote: true,
        text: htmlToText(String(j.jobDescription ?? '')),
        url: url.startsWith('https://') ? url : null,
        postedAt: j.pubDate ? new Date(String(j.pubDate)) : null,
      });
    }
  }
  return [...byId.values()];
}

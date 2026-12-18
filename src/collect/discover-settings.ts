// spec 002-more-companies FR-011, FR-015: fixed defaults, never built from profile, CV or evidence text.
export type DiscoverSettings = {
  keywords: string[];
  jobicyRegion: string;
  targetPath: string | null; // empty setting = target list off
  wwr: boolean; // true only for DISCOVER_WWR=1
};

export function readSettings(
  env: Record<string, string | undefined>,
): DiscoverSettings {
  return {
    keywords: ['react', 'typescript', 'frontend'],
    jobicyRegion: 'europe',
    targetPath: env.TARGET_COMPANIES_PATH?.trim() || null,
    wwr: env.DISCOVER_WWR?.trim() === '1',
  };
}

import { describe, expect, it } from 'vitest';
import { readSettings } from './discover-settings.ts';

describe('readSettings', () => {
  it('gives committed defaults: WWR off, target list off', () => {
    const s = readSettings({});
    expect(s.wwr).toBe(false); // spec 002-more-companies FR-015
    expect(s.targetPath).toBeNull();
    expect(s.keywords).toEqual(['react', 'typescript', 'frontend']);
    expect(s.jobicyRegion).toBe('europe');
  });
  it('treats empty values as off and only "1" turns WWR on', () => {
    expect(
      readSettings({ TARGET_COMPANIES_PATH: '', DISCOVER_WWR: '' }),
    ).toMatchObject({ targetPath: null, wwr: false });
    expect(readSettings({ DISCOVER_WWR: 'true' }).wwr).toBe(false);
    expect(
      readSettings({ DISCOVER_WWR: '1', TARGET_COMPANIES_PATH: '/x.md' }),
    ).toMatchObject({ wwr: true, targetPath: '/x.md' });
  });
});

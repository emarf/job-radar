import { describe, expect, it } from 'vitest';
import { readNotionSettings } from './notion-settings.ts';

describe('readNotionSettings', () => {
  it('is on when both are set, trimmed', () => {
    expect(
      readNotionSettings({
        NOTION_TOKEN: ' tok ',
        NOTION_DATA_SOURCE_ID: ' abc ',
      }),
    ).toEqual({ on: true, token: 'tok', dataSourceId: 'abc' });
  });
  it('names both when both are empty or missing', () => {
    expect(readNotionSettings({})).toEqual({
      on: false,
      missing: ['NOTION_TOKEN', 'NOTION_DATA_SOURCE_ID'],
    });
    expect(
      readNotionSettings({ NOTION_TOKEN: '', NOTION_DATA_SOURCE_ID: '' }),
    ).toMatchObject({ on: false, missing: expect.any(Array) });
  });
  it('names the one that is empty', () => {
    expect(readNotionSettings({ NOTION_TOKEN: 't' })).toEqual({
      on: false,
      missing: ['NOTION_DATA_SOURCE_ID'],
    });
    expect(readNotionSettings({ NOTION_DATA_SOURCE_ID: 'd' })).toEqual({
      on: false,
      missing: ['NOTION_TOKEN'],
    });
  });
  it('counts spaces only as empty', () => {
    expect(
      readNotionSettings({ NOTION_TOKEN: '   ', NOTION_DATA_SOURCE_ID: 'd' }),
    ).toEqual({ on: false, missing: ['NOTION_TOKEN'] });
  });
});

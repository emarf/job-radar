// spec 003-applied-filter B1, FR-001: the filter is on only when both settings are non-empty after trim.
// The id shape is checked by the reader (T3), not here.
export type NotionSettings =
  | { on: true; token: string; dataSourceId: string }
  | { on: false; missing: string[] };

export function readNotionSettings(
  env: Record<string, string | undefined>,
): NotionSettings {
  const token = env.NOTION_TOKEN?.trim() ?? '';
  const dataSourceId = env.NOTION_DATA_SOURCE_ID?.trim() ?? '';
  const missing = [
    ...(token ? [] : ['NOTION_TOKEN']),
    ...(dataSourceId ? [] : ['NOTION_DATA_SOURCE_ID']),
  ];
  return missing.length > 0
    ? { on: false, missing }
    : { on: true, token, dataSourceId };
}

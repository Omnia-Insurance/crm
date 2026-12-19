// W1 ran against v2.58, where these were feature flags; upstream later made them permanent and dropped the keys
export const LEGACY_RELATION_HOP_FEATURE_FLAG_KEY =
  'IS_ROW_LEVEL_PERMISSION_RELATION_HOP_ENABLED';

export const LEGACY_RECORD_ACCESS_FEATURE_FLAG_KEYS = [
  'IS_ACCESS_GROUPS_ENABLED',
  'IS_RECORD_LEVEL_SHARING_ENABLED',
  'IS_PRIVATE_RECORDS_ENABLED',
  'IS_RELATED_RECORD_PATHS_ENABLED',
];

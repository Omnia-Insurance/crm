import { msg } from '@lingui/core/macro';
import { SettingsPath } from 'twenty-shared/types';
import { IconPlug } from 'twenty-ui/icon';

import { type SettingsPageDefinition } from '@/settings/types/SettingsPageDefinition';

export const SETTINGS_INGESTION_PIPELINES_PAGE = {
  path: SettingsPath.IngestionPipelines,
  label: msg`Ingestion pipelines`,
  Icon: IconPlug,
} as const satisfies SettingsPageDefinition;

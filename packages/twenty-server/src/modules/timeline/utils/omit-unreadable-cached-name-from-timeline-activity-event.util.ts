import { type ObjectRecordEvent } from 'twenty-shared/database-events';
import { isPlainObject } from 'twenty-shared/utils';

import { type FlatEntityMaps } from 'src/engine/metadata-modules/flat-entity/types/flat-entity-maps.type';
import { type FlatObjectMetadata } from 'src/engine/metadata-modules/flat-object-metadata/types/flat-object-metadata.type';
import { type IsTimelineActivitySourceRecordReadable } from 'src/engine/permissions/record-read-custom-permissions/handlers/timeline-activity/utils/omit-unreadable-fields-from-timeline-activity-properties.util';
import { omitUnreadableTimelineActivityCachedName } from 'src/modules/timeline/utils/omit-unreadable-timeline-activity-cached-name.util';

export const omitUnreadableCachedNameFromTimelineActivityEvent = <
  TEvent extends ObjectRecordEvent,
>({
  event,
  isSourceRecordReadable,
  flatObjectMetadataMaps,
}: {
  event: TEvent;
  isSourceRecordReadable: IsTimelineActivitySourceRecordReadable;
  flatObjectMetadataMaps: FlatEntityMaps<FlatObjectMetadata>;
}): TEvent => {
  const properties: Record<string, unknown> = { ...event.properties };

  for (const snapshotKey of ['before', 'after']) {
    const snapshot = properties[snapshotKey];

    if (isPlainObject(snapshot)) {
      properties[snapshotKey] = omitUnreadableTimelineActivityCachedName({
        timelineActivity: snapshot,
        sourceColumns: snapshot,
        isSourceRecordReadable,
        flatObjectMetadataMaps,
      });
    }
  }

  const snapshot = isPlainObject(properties.after)
    ? properties.after
    : properties.before;
  const diff = properties.diff;

  if (isPlainObject(diff)) {
    const redactedDiff = omitUnreadableTimelineActivityCachedName({
      timelineActivity: diff,
      sourceColumns: isPlainObject(snapshot) ? snapshot : {},
      isSourceRecordReadable,
      flatObjectMetadataMaps,
    });

    if (redactedDiff !== diff) {
      const {
        linkedRecordCachedName: _linkedRecordCachedName,
        searchVector: _searchVector,
        ...readableDiff
      } = diff;

      properties.diff = readableDiff;
    }
  }

  return { ...event, properties } as TEvent;
};

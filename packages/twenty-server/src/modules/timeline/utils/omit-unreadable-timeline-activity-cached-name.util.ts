import { isDefined } from 'twenty-shared/utils';

import { type FlatEntityMaps } from 'src/engine/metadata-modules/flat-entity/types/flat-entity-maps.type';
import { type FlatObjectMetadata } from 'src/engine/metadata-modules/flat-object-metadata/types/flat-object-metadata.type';
import {
  type IsTimelineActivitySourceRecordReadable,
  resolveTimelineActivitySourceRecord,
} from 'src/engine/permissions/record-read-custom-permissions/handlers/timeline-activity/utils/omit-unreadable-fields-from-timeline-activity-properties.util';

// Omnia: upstream redacts an unreadable record's diff but keeps its cached name (often a lead's
// name) and the search vector built from it. Fails closed when the source record is unresolved.
export const omitUnreadableTimelineActivityCachedName = <
  TTimelineActivity extends Record<string, unknown>,
>({
  timelineActivity,
  sourceColumns,
  isSourceRecordReadable,
  flatObjectMetadataMaps,
}: {
  timelineActivity: TTimelineActivity;
  sourceColumns: Record<string, unknown>;
  isSourceRecordReadable: IsTimelineActivitySourceRecordReadable;
  flatObjectMetadataMaps: FlatEntityMaps<FlatObjectMetadata>;
}): TTimelineActivity => {
  const sourceRecord = resolveTimelineActivitySourceRecord({
    timelineActivity: sourceColumns,
    flatObjectMetadataMaps,
  });

  const isReadable =
    isDefined(sourceRecord?.recordId) &&
    isSourceRecordReadable({
      objectMetadataId: sourceRecord.flatObjectMetadata.id,
      recordId: sourceRecord.recordId,
    });

  if (isReadable) {
    return timelineActivity;
  }

  return {
    ...timelineActivity,
    ...('linkedRecordCachedName' in timelineActivity && {
      linkedRecordCachedName: null,
    }),
    ...('searchVector' in timelineActivity && { searchVector: null }),
  };
};

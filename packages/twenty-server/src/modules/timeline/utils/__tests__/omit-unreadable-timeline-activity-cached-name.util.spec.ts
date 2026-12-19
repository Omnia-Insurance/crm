import { type FlatEntityMaps } from 'src/engine/metadata-modules/flat-entity/types/flat-entity-maps.type';
import { type FlatObjectMetadata } from 'src/engine/metadata-modules/flat-object-metadata/types/flat-object-metadata.type';
import { omitUnreadableCachedNameFromTimelineActivityEvent } from 'src/modules/timeline/utils/omit-unreadable-cached-name-from-timeline-activity-event.util';
import { omitUnreadableTimelineActivityCachedName } from 'src/modules/timeline/utils/omit-unreadable-timeline-activity-cached-name.util';

const PERSON_OBJECT_ID = 'person-object-id';
const READABLE_PERSON_ID = 'readable-person-id';

const flatObjectMetadataMaps = {
  byUniversalIdentifier: {
    person: {
      id: PERSON_OBJECT_ID,
      nameSingular: 'person',
      fieldIds: [],
    },
  },
  universalIdentifierById: { [PERSON_OBJECT_ID]: 'person' },
  universalIdentifiersByApplicationId: {},
} as unknown as FlatEntityMaps<FlatObjectMetadata>;

const isSourceRecordReadable = ({ recordId }: { recordId: string }) =>
  recordId === READABLE_PERSON_ID;

const buildActivity = (linkedRecordId: string) => ({
  id: 'activity-id',
  linkedObjectMetadataId: PERSON_OBJECT_ID,
  linkedRecordId,
  linkedRecordCachedName: 'Cached name',
  searchVector: 'cached:1',
});

describe('omitUnreadableTimelineActivityCachedName', () => {
  it('keeps the cached name of a readable record', () => {
    const activity = buildActivity(READABLE_PERSON_ID);

    expect(
      omitUnreadableTimelineActivityCachedName({
        timelineActivity: activity,
        sourceColumns: activity,
        isSourceRecordReadable,
        flatObjectMetadataMaps,
      }),
    ).toBe(activity);
  });

  it('clears the cached name and search vector of an unreadable record', () => {
    const activity = buildActivity('restricted-person-id');

    expect(
      omitUnreadableTimelineActivityCachedName({
        timelineActivity: activity,
        sourceColumns: activity,
        isSourceRecordReadable,
        flatObjectMetadataMaps,
      }),
    ).toEqual({
      ...activity,
      linkedRecordCachedName: null,
      searchVector: null,
    });
  });

  it('fails closed when the source record cannot be resolved', () => {
    expect(
      omitUnreadableTimelineActivityCachedName({
        timelineActivity: { linkedRecordCachedName: 'Cached name' },
        sourceColumns: {},
        isSourceRecordReadable: () => true,
        flatObjectMetadataMaps,
      }),
    ).toEqual({ linkedRecordCachedName: null });
  });

  it('adds no field the activity was not read with', () => {
    expect(
      omitUnreadableTimelineActivityCachedName({
        timelineActivity: { id: 'activity-id' },
        sourceColumns: {},
        isSourceRecordReadable,
        flatObjectMetadataMaps,
      }),
    ).toEqual({ id: 'activity-id' });
  });
});

describe('omitUnreadableCachedNameFromTimelineActivityEvent', () => {
  it('redacts the snapshots and the diff of an unreadable record', () => {
    const after = buildActivity('restricted-person-id');
    const event = {
      recordId: 'activity-id',
      properties: {
        after,
        diff: {
          linkedRecordCachedName: { before: 'Old', after: 'Cached name' },
          happensAt: { before: 'a', after: 'b' },
        },
      },
    };

    const redactedEvent = omitUnreadableCachedNameFromTimelineActivityEvent({
      event: event as never,
      isSourceRecordReadable,
      flatObjectMetadataMaps,
    }) as unknown as typeof event;

    expect(redactedEvent.properties.after.linkedRecordCachedName).toBeNull();
    expect(redactedEvent.properties.diff).toEqual({
      happensAt: { before: 'a', after: 'b' },
    });
  });

  it('leaves the event of a readable record unchanged', () => {
    const after = buildActivity(READABLE_PERSON_ID);
    const event = { recordId: 'activity-id', properties: { after } };

    const redactedEvent = omitUnreadableCachedNameFromTimelineActivityEvent({
      event: event as never,
      isSourceRecordReadable,
      flatObjectMetadataMaps,
    }) as unknown as typeof event;

    expect(redactedEvent.properties.after).toBe(after);
  });
});

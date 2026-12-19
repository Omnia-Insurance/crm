import { useObjectMetadataItem } from '@/object-metadata/hooks/useObjectMetadataItem';
import { useLazyFindManyRecords } from '@/object-record/hooks/useLazyFindManyRecords';
import { ScopedRelationAliasesContext } from '@/object-record/record-column-scope/contexts/ScopedRelationAliasesContext';
import { useRelevantRecordsGqlFields } from '@/object-record/record-field/hooks/useRelevantRecordsGqlFields';
import { useFindManyRecordIndexTableParams } from '@/object-record/record-index/hooks/useFindManyRecordIndexTableParams';
import { useContext } from 'react';

export const useRecordIndexTableLazyQuery = (objectNameSingular: string) => {
  const params = useFindManyRecordIndexTableParams(objectNameSingular);

  const { objectMetadataItem } = useObjectMetadataItem({
    objectNameSingular,
  });

  const recordGqlFields = useRelevantRecordsGqlFields({
    objectMetadataItem,
  });

  const scopedRelationAliases = useContext(ScopedRelationAliasesContext);

  // OMNIA-CUSTOM: the table reads records from Jotai, and Apollo 4's InMemoryCache never evicts on its own,
  // so caching every list page grew memory until mobile browsers ran out (OOM)
  const { fetchMoreRecordsLazy, queryIdentifier, findManyRecordsLazy } =
    useLazyFindManyRecords({
      ...params,
      recordGqlFields,
      fetchPolicy: 'no-cache',
    });

  return {
    findManyRecordsLazy,
    fetchMoreRecordsLazy,
    // A column's scope changes loaded cells without changing the filter or sort, and its response key follows the scope
    queryIdentifier: `${queryIdentifier}${scopedRelationAliases
      .map(({ responseKey }) => responseKey)
      .toSorted()
      .join()}`,
  };
};

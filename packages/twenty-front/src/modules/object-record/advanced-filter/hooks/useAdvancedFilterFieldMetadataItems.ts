import { getOneToManyRelationFilterFieldMetadataItems } from '@/object-metadata/utils/getOneToManyRelationFilterFieldMetadataItems';
import { AdvancedFilterContext } from '@/object-record/advanced-filter/states/context/AdvancedFilterContext';
import { getAdvancedFilterFieldMetadataItems } from '@/object-record/advanced-filter/utils/getAdvancedFilterFieldMetadataItems';
import { useObjectPermissions } from '@/object-record/hooks/useObjectPermissions';
import { useFilterableFieldMetadataItems } from '@/object-record/record-filter/hooks/useFilterableFieldMetadataItems';
import { useContext } from 'react';

export const useAdvancedFilterFieldMetadataItems = () => {
  const { objectMetadataItem, shouldHideRelationFields } = useContext(
    AdvancedFilterContext,
  );
  const { filterableFieldMetadataItems } = useFilterableFieldMetadataItems(
    objectMetadataItem.id,
  );
  const { objectPermissionsByObjectMetadataId } = useObjectPermissions();

  return {
    advancedFilterFieldMetadataItems: getAdvancedFilterFieldMetadataItems({
      // OMNIA-CUSTOM: one-to-many relations are filterable in the advanced filter
      // only; the shared list also feeds the RLS predicate builder
      filterableFieldMetadataItems: [
        ...filterableFieldMetadataItems,
        ...getOneToManyRelationFilterFieldMetadataItems({
          objectMetadataItem,
          objectPermissionsByObjectMetadataId,
        }),
      ],
      shouldHideRelationFields,
    }),
  };
};

import { gql } from '@apollo/client';

export const OBJECT_PERMISSION_FRAGMENT = gql`
  fragment ObjectPermissionFragment on ObjectPermission {
    objectMetadataId
    canReadObjectRecords
    canUpdateObjectRecords
    canSoftDeleteObjectRecords
    canDestroyObjectRecords
    unreadableFields
    uneditableFields
    # OMNIA-CUSTOM: edit window per object (contract C3)
    editWindowMinutes
  }
`;

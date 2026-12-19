// A lookup column reads one field of the related record, so a sub-field that is itself a relation
// ("Lead / Lead Source") needs a formula field on the related object that flattens it to text
export const RELATION_SUB_FIELD_HELPER_FORMULA_FIELDS = [
  {
    objectNameSingular: 'person',
    subFieldName: 'leadSource',
    name: 'leadSourceName',
    label: 'Lead Source Name',
    expression: 'leadSource.name',
    universalIdentifier: 'd5f43299-cd8f-4c05-aee6-1f7395a5a5a8',
  },
  {
    objectNameSingular: 'person',
    subFieldName: 'familyMembers',
    name: 'familyMemberNames',
    label: 'Family Member Names',
    expression: 'join(familyMembers.name)',
    universalIdentifier: '57e6f5bc-2c61-4353-9348-064e4c860074',
  },
  {
    objectNameSingular: 'product',
    subFieldName: 'productType',
    name: 'productTypeName',
    label: 'Product Type Name',
    expression: 'productType.name',
    universalIdentifier: 'da3c3ab2-21db-4470-ab24-a0b8f6cb7de6',
  },
  {
    objectNameSingular: 'product',
    subFieldName: 'policies',
    name: 'policyNames',
    label: 'Policy Names',
    expression: 'join(policies.name)',
    universalIdentifier: 'c82a787b-3c7f-4841-bcd3-3384ccb7e08a',
  },
] as const;

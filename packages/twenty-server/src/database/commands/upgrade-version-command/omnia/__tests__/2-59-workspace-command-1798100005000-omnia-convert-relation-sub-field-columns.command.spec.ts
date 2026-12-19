import { getDataSourceToken } from '@nestjs/typeorm';
import { Test } from '@nestjs/testing';

import { FeatureFlagKey, FieldMetadataType } from 'twenty-shared/types';

import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { OmniaConvertRelationSubFieldColumnsCommand } from 'src/database/commands/upgrade-version-command/omnia/2-59-workspace-command-1798100005000-omnia-convert-relation-sub-field-columns.command';
import { FeatureFlagService } from 'src/engine/core-modules/feature-flag/services/feature-flag.service';
import { FieldMetadataService } from 'src/engine/metadata-modules/field-metadata/services/field-metadata.service';
import { ViewFieldService } from 'src/engine/metadata-modules/view-field/services/view-field.service';
import { WorkspaceCacheService } from 'src/engine/workspace-cache/services/workspace-cache.service';

const WORKSPACE_ID = '20202020-0000-0000-0000-000000000001';
const PERSON_ID = 'person-object-id';

const buildColumn = (id: string, subFieldName: string) => ({
  id,
  viewId: 'policies-view-id',
  fieldMetadataId: 'policy-lead-field-id',
  subFieldName,
  targetObjectMetadataId: PERSON_ID,
  targetObjectNameSingular: 'person',
  isVisible: true,
  size: 150,
  position: 4,
  aggregateOperation: null,
  viewFieldGroupId: null,
});

const setup = async ({
  setAsideColumns = [
    buildColumn('dob-column', 'dateOfBirth'),
    buildColumn('lead-source-column', 'leadSource'),
  ],
  targetFields = [
    { id: 'dob-field-id', objectMetadataId: PERSON_ID, name: 'dateOfBirth' },
  ],
  existingLookupColumns = [] as {
    viewId: string;
    fieldMetadataId: string;
    relationTargetFieldMetadataId: string;
  }[],
  isFormulaFieldEnabled = false,
} = {}) => {
  const fieldsAfterCreate = [
    ...targetFields,
    {
      id: 'lead-source-name-field-id',
      objectMetadataId: PERSON_ID,
      name: 'leadSourceName',
    },
  ];
  let targetFieldReads = 0;

  const query = jest.fn(async (sql: string) => {
    if (sql.includes('"viewField"."subFieldName" IS NOT NULL')) {
      return setAsideColumns;
    }
    if (sql.includes('FROM "core"."fieldMetadata"')) {
      targetFieldReads++;

      return targetFieldReads === 1 ? targetFields : fieldsAfterCreate;
    }
    if (sql.includes('"relationTargetFieldMetadataId" IS NOT NULL')) {
      return existingLookupColumns;
    }

    return [];
  });
  const createManyFields = jest.fn();
  const createMany = jest.fn();
  const enableFeatureFlags = jest.fn();
  const upsertWorkspaceFeatureFlag = jest.fn();
  const invalidateAndRecompute = jest.fn();

  const module = await Test.createTestingModule({
    providers: [
      OmniaConvertRelationSubFieldColumnsCommand,
      { provide: WorkspaceIteratorService, useValue: {} },
      { provide: getDataSourceToken(), useValue: { query } },
      { provide: FieldMetadataService, useValue: { createManyFields } },
      { provide: ViewFieldService, useValue: { createMany } },
      {
        provide: FeatureFlagService,
        useValue: {
          getWorkspaceFeatureFlagsMap: async () => ({
            [FeatureFlagKey.IS_FORMULA_FIELD_ENABLED]: isFormulaFieldEnabled,
          }),
          enableFeatureFlags,
          upsertWorkspaceFeatureFlag,
        },
      },
      { provide: WorkspaceCacheService, useValue: { invalidateAndRecompute } },
    ],
  }).compile();

  const command = module.get(OmniaConvertRelationSubFieldColumnsCommand);

  const run = (dryRun = false) =>
    command.runOnWorkspace({
      workspaceId: WORKSPACE_ID,
      options: { dryRun },
      index: 0,
      total: 1,
    });

  const deleteCalls = () =>
    query.mock.calls.filter(([sql]) => sql.startsWith('DELETE'));

  return {
    run,
    createManyFields,
    createMany,
    enableFeatureFlags,
    upsertWorkspaceFeatureFlag,
    invalidateAndRecompute,
    deleteCalls,
  };
};

describe('OmniaConvertRelationSubFieldColumnsCommand', () => {
  it('rebuilds each column as a lookup column, through a formula helper for a relation sub-field', async () => {
    const { run, createManyFields, createMany, deleteCalls } = await setup();

    await run();

    expect(createManyFields).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      createFieldInputs: [
        expect.objectContaining({
          objectMetadataId: PERSON_ID,
          name: 'leadSourceName',
          type: FieldMetadataType.TEXT,
          formula: { expression: 'leadSource.name', evaluation: 'STORED' },
        }),
      ],
    });
    expect(createMany).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      createViewFieldInputs: [
        expect.objectContaining({
          viewId: 'policies-view-id',
          fieldMetadataId: 'policy-lead-field-id',
          relationTargetFieldMetadataId: 'dob-field-id',
          isCanonical: false,
          position: 4,
          size: 150,
        }),
        expect.objectContaining({
          relationTargetFieldMetadataId: 'lead-source-name-field-id',
          isCanonical: false,
        }),
      ],
    });
    expect(deleteCalls()).toHaveLength(1);
  });

  it('turns the formula flag on only while it creates the helpers', async () => {
    const { run, enableFeatureFlags, upsertWorkspaceFeatureFlag } =
      await setup();

    await run();

    expect(enableFeatureFlags).toHaveBeenCalledWith(
      [FeatureFlagKey.IS_FORMULA_FIELD_ENABLED],
      WORKSPACE_ID,
    );
    expect(upsertWorkspaceFeatureFlag).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      featureFlag: FeatureFlagKey.IS_FORMULA_FIELD_ENABLED,
      value: false,
    });
  });

  it('leaves the formula flag alone when the workspace already has it', async () => {
    const { run, enableFeatureFlags, upsertWorkspaceFeatureFlag } = await setup(
      { isFormulaFieldEnabled: true },
    );

    await run();

    expect(enableFeatureFlags).not.toHaveBeenCalled();
    expect(upsertWorkspaceFeatureFlag).not.toHaveBeenCalled();
  });

  it('drops a column whose target field is gone and skips one that already exists', async () => {
    const { run, createManyFields, createMany, deleteCalls } = await setup({
      setAsideColumns: [
        buildColumn('dob-column', 'dateOfBirth'),
        buildColumn('gone-column', 'removedField'),
      ],
      existingLookupColumns: [
        {
          viewId: 'policies-view-id',
          fieldMetadataId: 'policy-lead-field-id',
          relationTargetFieldMetadataId: 'dob-field-id',
        },
      ],
    });

    await run();

    expect(createManyFields).not.toHaveBeenCalled();
    expect(createMany).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      createViewFieldInputs: [],
    });
    expect(deleteCalls()).toHaveLength(1);
  });

  it('changes nothing on a dry run', async () => {
    const { run, createManyFields, createMany, deleteCalls } = await setup();

    await run(true);

    expect(createManyFields).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
    expect(deleteCalls()).toHaveLength(0);
  });

  it('is a no-op once nothing is set aside', async () => {
    const { run, createMany, invalidateAndRecompute } = await setup({
      setAsideColumns: [],
    });

    await run();

    expect(createMany).not.toHaveBeenCalled();
    expect(invalidateAndRecompute).not.toHaveBeenCalled();
  });
});

import { Test } from '@nestjs/testing';

import { FeatureFlagKey } from 'twenty-shared/types';

import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { OmniaAttachRelationSubFieldHelperFormulasCommand } from 'src/database/commands/upgrade-version-command/omnia/2-69-workspace-command-1798100008000-omnia-attach-relation-sub-field-helper-formulas.command';
import { RELATION_SUB_FIELD_HELPER_FORMULA_FIELDS } from 'src/database/commands/upgrade-version-command/omnia/relation-sub-field-columns/constants/relation-sub-field-helper-formula-fields.constant';
import { FeatureFlagService } from 'src/engine/core-modules/feature-flag/services/feature-flag.service';
import { FieldMetadataService } from 'src/engine/metadata-modules/field-metadata/services/field-metadata.service';
import { WorkspaceCacheService } from 'src/engine/workspace-cache/services/workspace-cache.service';

const WORKSPACE_ID = '20202020-0000-0000-0000-000000000001';
const [LEAD_SOURCE_NAME, FAMILY_MEMBER_NAMES] =
  RELATION_SUB_FIELD_HELPER_FORMULA_FIELDS;

const setup = async ({
  fields = [
    {
      id: 'lead-source-name-id',
      universalIdentifier: LEAD_SOURCE_NAME.universalIdentifier,
      formula: null as unknown,
    },
    {
      id: 'family-member-names-id',
      universalIdentifier: FAMILY_MEMBER_NAMES.universalIdentifier,
      formula: { expression: FAMILY_MEMBER_NAMES.expression },
    },
  ],
  isFormulaFieldEnabled = false,
} = {}) => {
  const updateOneField = jest.fn();
  const enableFeatureFlags = jest.fn();
  const upsertWorkspaceFeatureFlag = jest.fn();

  const module = await Test.createTestingModule({
    providers: [
      OmniaAttachRelationSubFieldHelperFormulasCommand,
      { provide: WorkspaceIteratorService, useValue: {} },
      {
        provide: WorkspaceCacheService,
        useValue: {
          getOrRecompute: async () => ({
            flatFieldMetadataMaps: {
              byUniversalIdentifier: Object.fromEntries(
                fields.map((field) => [field.universalIdentifier, field]),
              ),
            },
          }),
        },
      },
      { provide: FieldMetadataService, useValue: { updateOneField } },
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
    ],
  }).compile();

  const command = module.get(OmniaAttachRelationSubFieldHelperFormulasCommand);

  const run = (dryRun = false) =>
    command.runOnWorkspace({
      workspaceId: WORKSPACE_ID,
      options: { dryRun },
      index: 0,
      total: 1,
    });

  return {
    run,
    updateOneField,
    enableFeatureFlags,
    upsertWorkspaceFeatureFlag,
  };
};

describe('OmniaAttachRelationSubFieldHelperFormulasCommand', () => {
  it('attaches the stored formula to a helper that has none, and only to it', async () => {
    const { run, updateOneField } = await setup();

    await run();

    expect(updateOneField).toHaveBeenCalledTimes(1);
    expect(updateOneField).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      updateFieldInput: {
        id: 'lead-source-name-id',
        formula: { expression: 'leadSource.name', evaluation: 'STORED' },
      },
    });
  });

  it('turns the formula flag on only while it writes the formulas', async () => {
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

  it('restores the flag even when a write fails', async () => {
    const { run, updateOneField, upsertWorkspaceFeatureFlag } = await setup();

    updateOneField.mockRejectedValueOnce(new Error('invalid formula'));

    await expect(run()).rejects.toThrow('invalid formula');
    expect(upsertWorkspaceFeatureFlag).toHaveBeenCalled();
  });

  it('leaves the flag alone when the workspace already has it', async () => {
    const { run, enableFeatureFlags, upsertWorkspaceFeatureFlag } = await setup(
      { isFormulaFieldEnabled: true },
    );

    await run();

    expect(enableFeatureFlags).not.toHaveBeenCalled();
    expect(upsertWorkspaceFeatureFlag).not.toHaveBeenCalled();
  });

  it('changes nothing on a dry run or once every helper has its formula', async () => {
    const dryRun = await setup();

    await dryRun.run(true);
    expect(dryRun.updateOneField).not.toHaveBeenCalled();

    const done = await setup({ fields: [] });

    await done.run();
    expect(done.updateOneField).not.toHaveBeenCalled();
    expect(done.enableFeatureFlags).not.toHaveBeenCalled();
  });
});

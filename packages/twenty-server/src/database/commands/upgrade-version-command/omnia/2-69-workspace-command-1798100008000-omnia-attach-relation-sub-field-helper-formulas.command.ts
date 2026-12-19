import { Command } from 'nest-commander';
import { FeatureFlagKey } from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RELATION_SUB_FIELD_HELPER_FORMULA_FIELDS } from 'src/database/commands/upgrade-version-command/omnia/relation-sub-field-columns/constants/relation-sub-field-helper-formula-fields.constant';
import { FeatureFlagService } from 'src/engine/core-modules/feature-flag/services/feature-flag.service';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { FieldMetadataService } from 'src/engine/metadata-modules/field-metadata/services/field-metadata.service';
import { WorkspaceCacheService } from 'src/engine/workspace-cache/services/workspace-cache.service';

// The 2.59 conversion creates the helper fields as plain text, because fieldMetadata.formula only
// exists from 2.65. Their stored formulas are attached here; formula fields are a beta behind
// IS_FORMULA_FIELD_ENABLED, which is on only while they are written.
@RegisteredWorkspaceCommand('2.69.0', 1798100008000)
@Command({
  name: 'upgrade:2-69:omnia-attach-relation-sub-field-helper-formulas',
  description:
    'Attach the stored formulas to the helper fields behind the converted relation sub-field columns',
})
export class OmniaAttachRelationSubFieldHelperFormulasCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    private readonly workspaceCacheService: WorkspaceCacheService,
    private readonly fieldMetadataService: FieldMetadataService,
    private readonly featureFlagService: FeatureFlagService,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    const isDryRun = options.dryRun ?? false;

    const { flatFieldMetadataMaps } =
      await this.workspaceCacheService.getOrRecompute(workspaceId, [
        'flatFieldMetadataMaps',
      ]);

    const helpersWithoutFormula =
      RELATION_SUB_FIELD_HELPER_FORMULA_FIELDS.flatMap((helper) => {
        const flatFieldMetadata =
          flatFieldMetadataMaps.byUniversalIdentifier[
            helper.universalIdentifier
          ];

        return isDefined(flatFieldMetadata) &&
          !isDefined(flatFieldMetadata.formula)
          ? [{ helper, fieldMetadataId: flatFieldMetadata.id }]
          : [];
      });

    if (helpersWithoutFormula.length === 0) {
      return;
    }

    this.logger.log(
      `${isDryRun ? '[DRY RUN] ' : ''}Workspace ${workspaceId}: attaching ${helpersWithoutFormula.length} helper formula(s)`,
    );

    if (isDryRun) {
      return;
    }

    const featureFlagsMap =
      await this.featureFlagService.getWorkspaceFeatureFlagsMap(workspaceId);
    const wasFormulaFieldEnabled =
      featureFlagsMap[FeatureFlagKey.IS_FORMULA_FIELD_ENABLED] === true;

    if (!wasFormulaFieldEnabled) {
      await this.featureFlagService.enableFeatureFlags(
        [FeatureFlagKey.IS_FORMULA_FIELD_ENABLED],
        workspaceId,
      );
    }

    try {
      for (const { helper, fieldMetadataId } of helpersWithoutFormula) {
        await this.fieldMetadataService.updateOneField({
          workspaceId,
          updateFieldInput: {
            id: fieldMetadataId,
            // Stored: an aggregate over a one-to-many relation can only be a stored formula
            formula: { expression: helper.expression, evaluation: 'STORED' },
          },
        });
      }
    } finally {
      if (!wasFormulaFieldEnabled) {
        await this.featureFlagService.upsertWorkspaceFeatureFlag({
          workspaceId,
          featureFlag: FeatureFlagKey.IS_FORMULA_FIELD_ENABLED,
          value: false,
        });
      }
    }
  }
}

import { InjectDataSource } from '@nestjs/typeorm';

import { Command } from 'nest-commander';
import {
  type AggregateOperations,
  FeatureFlagKey,
  FieldMetadataType,
} from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';
import { DataSource } from 'typeorm';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RELATION_SUB_FIELD_HELPER_FORMULA_FIELDS } from 'src/database/commands/upgrade-version-command/omnia/relation-sub-field-columns/constants/relation-sub-field-helper-formula-fields.constant';
import { SET_ASIDE_SUB_FIELD_COLUMN_DELETED_AT } from 'src/database/commands/upgrade-version-command/omnia/relation-sub-field-columns/constants/set-aside-sub-field-column-deleted-at.constant';
import { FeatureFlagService } from 'src/engine/core-modules/feature-flag/services/feature-flag.service';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { type CreateFieldInput } from 'src/engine/metadata-modules/field-metadata/dtos/create-field.input';
import { FieldMetadataService } from 'src/engine/metadata-modules/field-metadata/services/field-metadata.service';
import { ViewFieldService } from 'src/engine/metadata-modules/view-field/services/view-field.service';
import { WorkspaceCacheService } from 'src/engine/workspace-cache/services/workspace-cache.service';

type SetAsideSubFieldColumn = {
  id: string;
  viewId: string;
  fieldMetadataId: string;
  subFieldName: string;
  targetObjectMetadataId: string;
  targetObjectNameSingular: string;
  isVisible: boolean;
  size: number;
  position: number;
  aggregateOperation: AggregateOperations | null;
  viewFieldGroupId: string | null;
};

type TargetField = {
  id: string;
  objectMetadataId: string;
  name: string;
};

// Rebuilds the columns the 2.58 set-aside step soft-deleted as upstream lookup columns (contract C6
// retired). Runs after the 2.59 instance steps add isCanonical and relationTargetFieldMetadataId.
@RegisteredWorkspaceCommand('2.59.0', 1798100005000)
@Command({
  name: 'upgrade:2-59:omnia-convert-relation-sub-field-columns',
  description:
    'Rebuild the set-aside relation sub-field columns as lookup columns, with formula helpers for relation sub-fields',
})
export class OmniaConvertRelationSubFieldColumnsCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    @InjectDataSource()
    private readonly coreDataSource: DataSource,
    private readonly fieldMetadataService: FieldMetadataService,
    private readonly viewFieldService: ViewFieldService,
    private readonly featureFlagService: FeatureFlagService,
    private readonly workspaceCacheService: WorkspaceCacheService,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    const isDryRun = options.dryRun ?? false;
    const dryRunPrefix = isDryRun ? '[DRY RUN] ' : '';

    const setAsideColumns = await this.coreDataSource.query<
      SetAsideSubFieldColumn[]
    >(
      `SELECT "viewField"."id", "viewField"."viewId", "viewField"."fieldMetadataId",
              "viewField"."subFieldName", "viewField"."isVisible", "viewField"."size",
              "viewField"."position", "viewField"."aggregateOperation", "viewField"."viewFieldGroupId",
              "relationField"."relationTargetObjectMetadataId" AS "targetObjectMetadataId",
              "targetObject"."nameSingular" AS "targetObjectNameSingular"
       FROM "core"."viewField" "viewField"
       JOIN "core"."fieldMetadata" "relationField" ON "relationField"."id" = "viewField"."fieldMetadataId"
       JOIN "core"."objectMetadata" "targetObject" ON "targetObject"."id" = "relationField"."relationTargetObjectMetadataId"
       WHERE "viewField"."workspaceId" = $1 AND "viewField"."subFieldName" IS NOT NULL
         AND "viewField"."deletedAt" = $2`,
      [workspaceId, SET_ASIDE_SUB_FIELD_COLUMN_DELETED_AT],
    );

    if (setAsideColumns.length === 0) {
      return;
    }

    const helpersToCreate = RELATION_SUB_FIELD_HELPER_FORMULA_FIELDS.filter(
      (helper) =>
        setAsideColumns.some(
          (column) =>
            column.targetObjectNameSingular === helper.objectNameSingular &&
            column.subFieldName === helper.subFieldName,
        ),
    );

    this.logger.log(
      `${dryRunPrefix}Workspace ${workspaceId}: converting ${setAsideColumns.length} sub-field column(s) to lookup columns, with up to ${helpersToCreate.length} formula helper field(s)`,
    );

    if (isDryRun) {
      return;
    }

    const targetObjectMetadataIds = [
      ...new Set(
        setAsideColumns.map((column) => column.targetObjectMetadataId),
      ),
    ];

    await this.createMissingHelperFields({
      workspaceId,
      helpers: helpersToCreate,
      targetFields: await this.findTargetFields({
        workspaceId,
        targetObjectMetadataIds,
      }),
      setAsideColumns,
    });

    const targetFields = await this.findTargetFields({
      workspaceId,
      targetObjectMetadataIds,
    });

    const existingLookupColumnKeys = new Set(
      (
        await this.coreDataSource.query<
          {
            viewId: string;
            fieldMetadataId: string;
            relationTargetFieldMetadataId: string;
          }[]
        >(
          `SELECT "viewId", "fieldMetadataId", "relationTargetFieldMetadataId" FROM "core"."viewField"
           WHERE "workspaceId" = $1 AND "relationTargetFieldMetadataId" IS NOT NULL AND "deletedAt" IS NULL`,
          [workspaceId],
        )
      ).map(
        ({ viewId, fieldMetadataId, relationTargetFieldMetadataId }) =>
          `${viewId}:${fieldMetadataId}:${relationTargetFieldMetadataId}`,
      ),
    );

    const createViewFieldInputs = setAsideColumns.flatMap((column) => {
      const helper = RELATION_SUB_FIELD_HELPER_FORMULA_FIELDS.find(
        (candidate) =>
          candidate.objectNameSingular === column.targetObjectNameSingular &&
          candidate.subFieldName === column.subFieldName,
      );
      const targetFieldName = helper?.name ?? column.subFieldName;
      const targetField = targetFields.find(
        (field) =>
          field.objectMetadataId === column.targetObjectMetadataId &&
          field.name === targetFieldName,
      );

      if (!isDefined(targetField)) {
        this.logger.warn(
          `Workspace ${workspaceId}: dropping column ${column.id}, ${column.targetObjectNameSingular}.${targetFieldName} no longer exists`,
        );

        return [];
      }

      const key = `${column.viewId}:${column.fieldMetadataId}:${targetField.id}`;

      if (existingLookupColumnKeys.has(key)) {
        return [];
      }

      existingLookupColumnKeys.add(key);

      return [
        {
          viewId: column.viewId,
          fieldMetadataId: column.fieldMetadataId,
          relationTargetFieldMetadataId: targetField.id,
          isCanonical: false,
          isVisible: column.isVisible,
          size: column.size,
          position: column.position,
          aggregateOperation: column.aggregateOperation ?? undefined,
          viewFieldGroupId: column.viewFieldGroupId ?? undefined,
        },
      ];
    });

    await this.viewFieldService.createMany({
      workspaceId,
      createViewFieldInputs,
    });

    await this.coreDataSource.query(
      `DELETE FROM "core"."viewField"
       WHERE "workspaceId" = $1 AND "subFieldName" IS NOT NULL AND "deletedAt" = $2`,
      [workspaceId, SET_ASIDE_SUB_FIELD_COLUMN_DELETED_AT],
    );

    await this.workspaceCacheService.invalidateAndRecompute(workspaceId, [
      'flatViewFieldMaps',
      'flatViewMaps',
    ]);
  }

  private async findTargetFields({
    workspaceId,
    targetObjectMetadataIds,
  }: {
    workspaceId: string;
    targetObjectMetadataIds: string[];
  }): Promise<TargetField[]> {
    return this.coreDataSource.query<TargetField[]>(
      `SELECT "id", "objectMetadataId", "name" FROM "core"."fieldMetadata"
       WHERE "workspaceId" = $1 AND "objectMetadataId" = ANY($2::uuid[]) AND "isActive" = true`,
      [workspaceId, targetObjectMetadataIds],
    );
  }

  private async createMissingHelperFields({
    workspaceId,
    helpers,
    targetFields,
    setAsideColumns,
  }: {
    workspaceId: string;
    helpers: (typeof RELATION_SUB_FIELD_HELPER_FORMULA_FIELDS)[number][];
    targetFields: TargetField[];
    setAsideColumns: SetAsideSubFieldColumn[];
  }): Promise<void> {
    const createFieldInputs = helpers.flatMap(
      (helper): Omit<CreateFieldInput, 'workspaceId'>[] => {
        const objectMetadataId = setAsideColumns.find(
          (column) =>
            column.targetObjectNameSingular === helper.objectNameSingular,
        )?.targetObjectMetadataId;

        if (
          !isDefined(objectMetadataId) ||
          targetFields.some(
            (field) =>
              field.objectMetadataId === objectMetadataId &&
              field.name === helper.name,
          )
        ) {
          return [];
        }

        return [
          {
            objectMetadataId,
            universalIdentifier: helper.universalIdentifier,
            type: FieldMetadataType.TEXT,
            name: helper.name,
            label: helper.label,
            icon: 'IconMathFunction',
            isNullable: true,
            // Stored: an aggregate over a one-to-many relation can only be a stored formula
            formula: { expression: helper.expression, evaluation: 'STORED' },
          },
        ];
      },
    );

    if (createFieldInputs.length === 0) {
      return;
    }

    // Formula fields are a beta behind this flag; it is on only while the helpers are created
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
      await this.fieldMetadataService.createManyFields({
        workspaceId,
        createFieldInputs,
      });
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

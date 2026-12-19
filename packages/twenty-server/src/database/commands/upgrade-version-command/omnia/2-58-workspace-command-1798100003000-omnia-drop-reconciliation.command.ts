import { Command } from 'nest-commander';
import { IsNull, Not } from 'typeorm';
import { TWENTY_STANDARD_APPLICATION_UNIVERSAL_IDENTIFIER } from 'twenty-shared/application';
import { FileFolder } from 'twenty-shared/types';
import { isDefined, isNonEmptyArray } from 'twenty-shared/utils';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { FileStorageService } from 'src/engine/core-modules/file-storage/services/file-storage.service';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { findFlatEntityByUniversalIdentifier } from 'src/engine/metadata-modules/flat-entity/utils/find-flat-entity-by-universal-identifier.util';
import { type FlatPermissionFlag } from 'src/engine/metadata-modules/flat-permission-flag/types/flat-permission-flag.type';
import { ObjectMetadataService } from 'src/engine/metadata-modules/object-metadata/object-metadata.service';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import { WorkspaceCacheService } from 'src/engine/workspace-cache/services/workspace-cache.service';
import { WorkspaceMigrationBuilderException } from 'src/engine/workspace-manager/workspace-migration/exceptions/workspace-migration-builder-exception';
import { WorkspaceMigrationValidateBuildAndRunService } from 'src/engine/workspace-manager/workspace-migration/services/workspace-migration-validate-build-and-run-service';

// Child objects first so each delete only drops relations to objects still present.
const RECONCILIATION_OBJECT_NAMES = [
  'reviewItem',
  'reconciliationDecisionRule',
  'reconciliation',
  'carrierConfig',
] as const;

const RECONCILIATION_ATTACHMENT_TARGET_COLUMNS = [
  'targetReviewItemId',
  'targetReconciliationDecisionRuleId',
  'targetReconciliationId',
  'targetCarrierConfigId',
] as const;

const RECONCILIATION_PERMISSION_FLAG_UNIVERSAL_IDENTIFIER =
  '091125f0-bdb5-4c67-944f-8c4c66de4a76';

type AttachmentFileRow = {
  id: string;
  file: { fileId?: string }[] | null;
};

// Reconciliation is retired. Its carrier files are PHI, so they are destroyed (row and stored file)
// before the objects go; otherwise they would outlive their targets as untargeted attachments.
@RegisteredWorkspaceCommand('2.58.0', 1798100003000)
@Command({
  name: 'upgrade:2-58:omnia-drop-reconciliation',
  description:
    'Delete the retired reconciliation objects, their carrier files and the RECONCILIATION permission flag',
})
export class OmniaDropReconciliationCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    private readonly workspaceCacheService: WorkspaceCacheService,
    private readonly objectMetadataService: ObjectMetadataService,
    private readonly workspaceOrmManager: WorkspaceOrmManager,
    private readonly fileStorageService: FileStorageService,
    private readonly workspaceMigrationValidateBuildAndRunService: WorkspaceMigrationValidateBuildAndRunService,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    const isDryRun = options.dryRun ?? false;
    const dryRunPrefix = isDryRun ? '[DRY RUN] ' : '';

    const { flatObjectMetadataMaps } =
      await this.workspaceCacheService.getOrRecompute(workspaceId, [
        'flatObjectMetadataMaps',
      ]);

    const reconciliationObjects = Object.values(
      flatObjectMetadataMaps.byUniversalIdentifier,
    ).filter(
      (flatObjectMetadata) =>
        isDefined(flatObjectMetadata) &&
        (RECONCILIATION_OBJECT_NAMES as readonly string[]).includes(
          flatObjectMetadata.nameSingular,
        ),
    );

    if (isNonEmptyArray(reconciliationObjects)) {
      await this.destroyReconciliationAttachments({
        workspaceId,
        presentObjectNames: reconciliationObjects.map(
          (flatObjectMetadata) => flatObjectMetadata?.nameSingular ?? '',
        ),
        isDryRun,
      });
    }

    for (const objectName of RECONCILIATION_OBJECT_NAMES) {
      const flatObjectMetadata = reconciliationObjects.find(
        (candidate) => candidate?.nameSingular === objectName,
      );

      if (!isDefined(flatObjectMetadata)) {
        continue;
      }

      this.logger.log(
        `${dryRunPrefix}Workspace ${workspaceId}: deleting ${objectName} object`,
      );

      if (isDryRun) {
        continue;
      }

      await this.objectMetadataService.deleteOneObject({
        shouldDeferActions: false,
        deleteObjectInput: { id: flatObjectMetadata.id },
        workspaceId,
        isSystemBuild: true,
      });
    }

    await this.deleteReconciliationPermissionFlag({
      workspaceId,
      isDryRun,
      dryRunPrefix,
    });
  }

  private async destroyReconciliationAttachments({
    workspaceId,
    presentObjectNames,
    isDryRun,
  }: {
    workspaceId: string;
    presentObjectNames: string[];
    isDryRun: boolean;
  }): Promise<void> {
    const targetColumns = RECONCILIATION_ATTACHMENT_TARGET_COLUMNS.filter(
      (column, index) =>
        presentObjectNames.includes(RECONCILIATION_OBJECT_NAMES[index]),
    );

    if (!isNonEmptyArray(targetColumns)) {
      return;
    }

    // System work: the retirement must reach every carrier file, whoever uploaded it.
    const attachmentRepository =
      this.workspaceOrmManager.getRepositoryWithoutPermissionChecks<AttachmentFileRow>(
        'attachment',
      );

    const attachments = await attachmentRepository.find({
      select: { id: true, file: true },
      where: targetColumns.map((column) => ({ [column]: Not(IsNull()) })),
      withDeleted: true,
    });

    this.logger.log(
      `${isDryRun ? '[DRY RUN] ' : ''}Workspace ${workspaceId}: destroying ${attachments.length} reconciliation attachment(s)`,
    );

    if (isDryRun || !isNonEmptyArray(attachments)) {
      return;
    }

    for (const attachment of attachments) {
      for (const fileId of (attachment.file ?? [])
        .map((fileItem) => fileItem.fileId)
        .filter(isDefined)) {
        // A file row that is already gone must not block the retirement of the rest
        await this.fileStorageService
          .deleteByFileId({
            fileId,
            workspaceId,
            fileFolder: FileFolder.FilesField,
          })
          .catch((error: Error) =>
            this.logger.warn(
              `Workspace ${workspaceId}: could not delete file ${fileId}: ${error.message}`,
            ),
          );
      }
    }

    await attachmentRepository.delete(
      attachments.map((attachment) => attachment.id),
    );
  }

  private async deleteReconciliationPermissionFlag({
    workspaceId,
    isDryRun,
    dryRunPrefix,
  }: {
    workspaceId: string;
    isDryRun: boolean;
    dryRunPrefix: string;
  }): Promise<void> {
    const { flatPermissionFlagMaps, flatRolePermissionFlagMaps } =
      await this.workspaceCacheService.getOrRecompute(workspaceId, [
        'flatPermissionFlagMaps',
        'flatRolePermissionFlagMaps',
      ]);

    const reconciliationPermissionFlag =
      findFlatEntityByUniversalIdentifier<FlatPermissionFlag>({
        flatEntityMaps: flatPermissionFlagMaps,
        universalIdentifier:
          RECONCILIATION_PERMISSION_FLAG_UNIVERSAL_IDENTIFIER,
      });

    if (!isDefined(reconciliationPermissionFlag)) {
      return;
    }

    const rolePermissionFlagsToDelete = Object.values(
      flatRolePermissionFlagMaps.byUniversalIdentifier,
    ).filter(
      (flatRolePermissionFlag) =>
        isDefined(flatRolePermissionFlag) &&
        flatRolePermissionFlag.permissionFlagId ===
          reconciliationPermissionFlag.id,
    );

    this.logger.log(
      `${dryRunPrefix}Workspace ${workspaceId}: deleting the RECONCILIATION permission flag and ${rolePermissionFlagsToDelete.length} role grant(s)`,
    );

    if (isDryRun) {
      return;
    }

    const result =
      await this.workspaceMigrationValidateBuildAndRunService.validateBuildAndRunLegacyWorkspaceMigration(
        {
          shouldDeferActions: false,
          workspaceId,
          isSystemBuild: true,
          applicationUniversalIdentifier:
            TWENTY_STANDARD_APPLICATION_UNIVERSAL_IDENTIFIER,
          allFlatEntityOperationByMetadataName: {
            rolePermissionFlag: {
              flatEntityToCreate: [],
              flatEntityToDelete: rolePermissionFlagsToDelete.filter(isDefined),
              flatEntityToUpdate: [],
            },
            permissionFlag: {
              flatEntityToCreate: [],
              flatEntityToDelete: [reconciliationPermissionFlag],
              flatEntityToUpdate: [],
            },
          },
        },
      );

    if (result.status === 'fail') {
      throw new WorkspaceMigrationBuilderException(
        result,
        `Failed to delete the RECONCILIATION permission flag for workspace ${workspaceId}`,
      );
    }
  }
}

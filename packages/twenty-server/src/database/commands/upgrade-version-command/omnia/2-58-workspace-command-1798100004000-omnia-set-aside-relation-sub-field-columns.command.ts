import { InjectDataSource } from '@nestjs/typeorm';

import { Command } from 'nest-commander';
import { DataSource } from 'typeorm';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { SET_ASIDE_SUB_FIELD_COLUMN_DELETED_AT } from 'src/database/commands/upgrade-version-command/omnia/relation-sub-field-columns/constants/set-aside-sub-field-column-deleted-at.constant';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { WorkspaceCacheService } from 'src/engine/workspace-cache/services/workspace-cache.service';

// Upstream 2.59 rebuilds the view field unique index on (fieldMetadataId, viewId), which the Omnia
// sub-field columns ("Lead / Date of Birth") break. They are soft-deleted here and rebuilt as
// lookup columns by the 2.59 omnia-convert-relation-sub-field-columns step. Raw SQL, as the
// entity no longer maps subFieldName.
@RegisteredWorkspaceCommand('2.58.0', 1798100004000)
@Command({
  name: 'upgrade:2-58:omnia-set-aside-relation-sub-field-columns',
  description:
    'Soft-delete relation sub-field view columns before the 2.59 view field index rebuild',
})
export class OmniaSetAsideRelationSubFieldColumnsCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    @InjectDataSource()
    private readonly coreDataSource: DataSource,
    private readonly workspaceCacheService: WorkspaceCacheService,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    const isDryRun = options.dryRun ?? false;

    const [{ count }] = await this.coreDataSource.query<{ count: number }[]>(
      `SELECT COUNT(*)::int AS "count" FROM "core"."viewField"
       WHERE "workspaceId" = $1 AND "subFieldName" IS NOT NULL AND "deletedAt" IS NULL`,
      [workspaceId],
    );

    if (count === 0) {
      return;
    }

    this.logger.log(
      `${isDryRun ? '[DRY RUN] ' : ''}Workspace ${workspaceId}: setting aside ${count} relation sub-field column(s)`,
    );

    if (isDryRun) {
      return;
    }

    await this.coreDataSource.query(
      `UPDATE "core"."viewField" SET "deletedAt" = $2
       WHERE "workspaceId" = $1 AND "subFieldName" IS NOT NULL AND "deletedAt" IS NULL`,
      [workspaceId, SET_ASIDE_SUB_FIELD_COLUMN_DELETED_AT],
    );

    await this.workspaceCacheService.invalidateAndRecompute(workspaceId, [
      'flatViewFieldMaps',
    ]);
  }
}

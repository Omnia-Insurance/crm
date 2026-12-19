import { InjectDataSource } from '@nestjs/typeorm';

import { Command } from 'nest-commander';
import { DataSource } from 'typeorm';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';

// Required fields are Twenty validation rules now; the Omnia-only column is retired. A workspace step
// because 2.58's instance steps all ran before its workspace steps, so a new instance step would be
// skipped by the upgrade cursor. The drop is instance-wide and idempotent.
@RegisteredWorkspaceCommand('2.58.0', 1798100002000)
@Command({
  name: 'upgrade:2-58:omnia-drop-field-metadata-required-condition',
  description:
    'Drop the retired Omnia requiredCondition column from field metadata',
})
export class OmniaDropFieldMetadataRequiredConditionCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    @InjectDataSource()
    private readonly coreDataSource: DataSource,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    const [{ exists }] = await this.coreDataSource.query<{ exists: boolean }[]>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'core'
           AND table_name = 'fieldMetadata'
           AND column_name = 'requiredCondition'
       ) AS "exists"`,
    );

    if (!exists) {
      return;
    }

    this.logger.log(
      `${options.dryRun ? '[DRY RUN] ' : ''}Dropping core.fieldMetadata.requiredCondition`,
    );

    if (options.dryRun) {
      return;
    }

    await this.coreDataSource.query(
      'ALTER TABLE "core"."fieldMetadata" DROP COLUMN IF EXISTS "requiredCondition"',
    );
  }
}

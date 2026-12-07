import { InjectDataSource } from '@nestjs/typeorm';

import { Command } from 'nest-commander';
import { FieldMetadataType } from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';
import { DataSource } from 'typeorm';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { FieldMetadataService } from 'src/engine/metadata-modules/field-metadata/services/field-metadata.service';

// Same identifier as LEAD_SOURCE_COST_PER_LEAD_FIELD_ID in the Brokerage app,
// so adopting the app later claims this field instead of duplicating it.
const LEAD_SOURCE_COST_PER_LEAD_FIELD_UNIVERSAL_IDENTIFIER =
  '854e7e0f-1a3b-49f2-a7e7-b2691c845364';

// Purchased lists are paid once per record, which costPerCall cannot express.
@RegisteredWorkspaceCommand('2.58.0', 1796660572126)
@Command({
  name: 'upgrade:2-58:omnia-add-lead-source-cost-per-lead-field',
  description: 'Add the Cost Per Lead currency field to the Lead Source object',
})
export class OmniaAddLeadSourceCostPerLeadFieldCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    private readonly fieldMetadataService: FieldMetadataService,
    @InjectDataSource()
    private readonly coreDataSource: DataSource,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    const [leadSourceObject] = await this.coreDataSource.query<
      { id: string; hasCostPerLead: boolean }[]
    >(
      `SELECT "objectMetadata"."id",
              EXISTS (
                SELECT 1 FROM "core"."fieldMetadata" "fieldMetadata"
                WHERE "fieldMetadata"."objectMetadataId" = "objectMetadata"."id"
                  AND "fieldMetadata"."name" = 'costPerLead'
              ) AS "hasCostPerLead"
       FROM "core"."objectMetadata" "objectMetadata"
       WHERE "objectMetadata"."workspaceId" = $1
         AND "objectMetadata"."nameSingular" = 'leadSource'`,
      [workspaceId],
    );

    if (!isDefined(leadSourceObject) || leadSourceObject.hasCostPerLead) {
      return;
    }

    this.logger.log(
      `${options.dryRun ? '[DRY RUN] ' : ''}Workspace ${workspaceId}: adding costPerLead to leadSource`,
    );

    if (options.dryRun) {
      return;
    }

    await this.fieldMetadataService.createManyFields({
      workspaceId,
      createFieldInputs: [
        {
          objectMetadataId: leadSourceObject.id,
          universalIdentifier:
            LEAD_SOURCE_COST_PER_LEAD_FIELD_UNIVERSAL_IDENTIFIER,
          type: FieldMetadataType.CURRENCY,
          name: 'costPerLead',
          label: 'Cost Per Lead',
          description: 'Price paid per record for a purchased list',
          icon: 'IconCurrencyDollar',
          isNullable: true,
        },
      ],
    });
  }
}

import { InjectDataSource } from '@nestjs/typeorm';

import { Command, Option } from 'nest-commander';
import { isDefined } from 'twenty-shared/utils';
import { DataSource } from 'typeorm';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import {
  type RunOnWorkspaceArgs,
  type WorkspaceCommandOptions,
} from 'src/database/commands/command-runners/workspace.command-runner';
import { CoreEntityCacheService } from 'src/engine/core-entity-cache/services/core-entity-cache.service';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';
import { DuplicateLeadAbsorptionService } from 'src/modules/lead/services/duplicate-lead-absorption.service';
import { normalizeLeadFullName } from 'src/modules/lead/utils/normalize-lead-full-name.util';
import { planDuplicateLeadMerges } from 'src/modules/lead/utils/plan-duplicate-lead-merges.util';

type MergeDuplicateLeadsOptions = WorkspaceCommandOptions & {
  limit?: number;
  batchSize?: number;
  delayMs?: number;
  maxGroupSize?: number;
};

type SharedPhoneLeadRow = {
  id: string;
  phoneNumber: string;
  firstName: string | null;
  lastName: string | null;
  assignedAgentId: string | null;
  createdAt: Date;
};

const parsePositiveInteger = (value: string, flag: string): number => {
  const parsed = parseInt(value, 10);

  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${flag} must be a positive integer`);
  }

  return parsed;
};

// Record events are handled after the merge returns; closing Redis before
// they finish drops the webhook for the last merges.
const EVENT_SETTLE_DELAY_MS = 10_000;

const sleep = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

// One-off cleanup for leads created before the create hook existed. Every
// merge emits webhook events, so it runs in small paced batches.
@Command({
  name: 'workspace:merge-duplicate-leads',
  description:
    'Merge leads that share a primary phone and are the same person into the oldest one',
})
export class MergeDuplicateLeadsCommand extends ProvisionedWorkspaceCommandRunner<MergeDuplicateLeadsOptions> {
  @Option({
    flags: '--limit <count>',
    description: 'Merge at most this many phone numbers, oldest groups first',
  })
  parseLimit(value: string): number {
    return parsePositiveInteger(value, '--limit');
  }

  @Option({
    flags: '--batch-size <count>',
    description: 'Phone numbers merged between pauses (default 20)',
  })
  parseBatchSize(value: string): number {
    return parsePositiveInteger(value, '--batch-size');
  }

  @Option({
    flags: '--delay-ms <milliseconds>',
    description: 'Pause between batches (default 1000)',
  })
  parseDelayMs(value: string): number {
    return parsePositiveInteger(value, '--delay-ms');
  }

  @Option({
    flags: '--max-group-size <count>',
    description:
      'Skip numbers with more leads than this; likely a shared line (default 25)',
  })
  parseMaxGroupSize(value: string): number {
    return parsePositiveInteger(value, '--max-group-size');
  }

  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    private readonly duplicateLeadAbsorptionService: DuplicateLeadAbsorptionService,
    private readonly coreEntityCacheService: CoreEntityCacheService,
    @InjectDataSource()
    private readonly coreDataSource: DataSource,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs<MergeDuplicateLeadsOptions>): Promise<void> {
    const batchSize = options.batchSize ?? 20;
    const delayMs = options.delayMs ?? 1000;

    const plan = planDuplicateLeadMerges({
      candidates: (await this.findLeadsOnSharedPhones(workspaceId)).map(
        (row) => ({
          id: row.id,
          phoneNumber: row.phoneNumber,
          fullName: normalizeLeadFullName(row),
          assignedAgentId: row.assignedAgentId,
          createdAt: new Date(row.createdAt),
        }),
      ),
      maxGroupSize: options.maxGroupSize ?? 25,
    });

    const merges = isDefined(options.limit)
      ? plan.merges.slice(0, options.limit)
      : plan.merges;
    const leadsToAbsorb = merges.reduce(
      (total, { absorbedLeadIds }) => total + absorbedLeadIds.length,
      0,
    );

    // Ids and counts only: phone numbers and names stay out of the logs
    this.logger.log(
      `Workspace ${workspaceId}: ${plan.merges.length} phone number(s) to merge, ${merges.length} in this run absorbing ${leadsToAbsorb} lead(s). Skipped: ${plan.skippedForDifferentNames} with different names, ${plan.skippedForDifferentAgents} with different agents, ${plan.skippedForGroupSize} over the group size cap`,
    );

    if (options.dryRun) {
      for (const { keptLeadId, absorbedLeadIds } of merges) {
        this.logger.log(
          `[DRY RUN] Would keep ${keptLeadId} and absorb ${absorbedLeadIds.join(', ')}`,
        );
      }

      return;
    }

    const workspace = await this.coreEntityCacheService.get(
      'workspaceEntity',
      workspaceId,
    );

    if (!isDefined(workspace)) {
      throw new Error(`Workspace ${workspaceId} not found`);
    }

    let absorbedLeadCount = 0;
    let failedLeadCount = 0;

    for (let index = 0; index < merges.length; index++) {
      const { keptLeadId, absorbedLeadIds } = merges[index];

      const result = await this.duplicateLeadAbsorptionService.mergeLeadsInto({
        workspace,
        keptLeadId,
        absorbedLeadIds,
      });

      absorbedLeadCount += result.absorbedLeadIds.length;
      failedLeadCount += result.failedLeadIds.length;

      const isEndOfBatch = (index + 1) % batchSize === 0;

      if (isEndOfBatch || index === merges.length - 1) {
        this.logger.log(
          `Workspace ${workspaceId}: ${index + 1}/${merges.length} phone number(s) done, ${absorbedLeadCount} lead(s) absorbed, ${failedLeadCount} failed`,
        );
      }

      if (isEndOfBatch && index < merges.length - 1) {
        await sleep(delayMs);
      }
    }

    if (merges.length > 0) {
      await sleep(EVENT_SETTLE_DELAY_MS);
    }
  }

  // System read: the command acts for no user and logs ids and counts only
  private findLeadsOnSharedPhones(
    workspaceId: string,
  ): Promise<SharedPhoneLeadRow[]> {
    const schemaName = getWorkspaceSchemaName(workspaceId);

    return this.coreDataSource.query<SharedPhoneLeadRow[]>(
      `SELECT "id",
              "phonesPrimaryPhoneNumber" AS "phoneNumber",
              "nameFirstName" AS "firstName",
              "nameLastName" AS "lastName",
              "assignedAgentId",
              "createdAt"
       FROM "${schemaName}"."person"
       WHERE "deletedAt" IS NULL
         AND "phonesPrimaryPhoneNumber" IN (
           SELECT "phonesPrimaryPhoneNumber"
           FROM "${schemaName}"."person"
           WHERE "deletedAt" IS NULL
             AND COALESCE("phonesPrimaryPhoneNumber", '') <> ''
           GROUP BY "phonesPrimaryPhoneNumber"
           HAVING count(*) > 1
         )
       ORDER BY "createdAt", "id"`,
    );
  }
}

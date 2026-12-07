import { Injectable, Logger } from '@nestjs/common';

import { type ObjectRecord } from 'twenty-shared/types';

import { type WorkspacePostQueryHookInstance } from 'src/engine/api/graphql/workspace-query-runner/workspace-query-hook/interfaces/workspace-query-hook.interface';

import { WorkspaceQueryHook } from 'src/engine/api/graphql/workspace-query-runner/workspace-query-hook/decorators/workspace-query-hook.decorator';
import { WorkspaceQueryHookType } from 'src/engine/api/graphql/workspace-query-runner/workspace-query-hook/types/workspace-query-hook.type';
import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { DuplicateLeadAbsorptionService } from 'src/modules/lead/services/duplicate-lead-absorption.service';

@Injectable()
@WorkspaceQueryHook({
  key: `person.createMany`,
  type: WorkspaceQueryHookType.POST_HOOK,
})
export class PersonCreateManyPostQueryHook implements WorkspacePostQueryHookInstance {
  private readonly logger = new Logger(PersonCreateManyPostQueryHook.name);

  constructor(
    private readonly duplicateLeadAbsorptionService: DuplicateLeadAbsorptionService,
  ) {}

  async execute(
    authContext: WorkspaceAuthContext,
    _objectName: string,
    payload: ObjectRecord[],
  ): Promise<void> {
    try {
      await this.duplicateLeadAbsorptionService.absorbDuplicatesIntoNewLeads({
        authContext,
        leadIds: payload.map(({ id }) => id),
      });
    } catch (error) {
      // The leads are already created; a failed cleanup must not fail the request
      this.logger.error(
        `Duplicate lead absorption failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

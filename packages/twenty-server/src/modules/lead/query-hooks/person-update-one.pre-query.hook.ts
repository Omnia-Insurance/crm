import { Injectable, Logger } from '@nestjs/common';

import { isDefined } from 'twenty-shared/utils';

import { type WorkspacePreQueryHookInstance } from 'src/engine/api/graphql/workspace-query-runner/workspace-query-hook/interfaces/workspace-query-hook.interface';
import { type UpdateOneResolverArgs } from 'src/engine/api/graphql/workspace-resolver-builder/interfaces/workspace-resolvers-builder.interface';

import { WorkspaceQueryHook } from 'src/engine/api/graphql/workspace-query-runner/workspace-query-hook/decorators/workspace-query-hook.decorator';
import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { DuplicateLeadAbsorptionService } from 'src/modules/lead/services/duplicate-lead-absorption.service';

@Injectable()
@WorkspaceQueryHook(`person.updateOne`)
export class PersonUpdateOnePreQueryHook implements WorkspacePreQueryHookInstance {
  private readonly logger = new Logger(PersonUpdateOnePreQueryHook.name);

  constructor(
    private readonly duplicateLeadAbsorptionService: DuplicateLeadAbsorptionService,
  ) {}

  async execute(
    authContext: WorkspaceAuthContext,
    _objectName: string,
    payload: UpdateOneResolverArgs,
  ): Promise<UpdateOneResolverArgs> {
    const { name, phones } = payload.data;

    // Only a phone or name edit can turn a lead into a duplicate; every other
    // edit skips the lookup.
    if (!isDefined(name) && !isDefined(phones)) {
      return payload;
    }

    try {
      await this.duplicateLeadAbsorptionService.absorbDuplicatesBeforeLeadEdit({
        authContext,
        leadId: payload.id,
        pendingEdit: { name, phones },
      });
    } catch (error) {
      // A failed cleanup must not block the edit itself
      this.logger.error(
        `Duplicate lead absorption failed for ${payload.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    return payload;
  }
}

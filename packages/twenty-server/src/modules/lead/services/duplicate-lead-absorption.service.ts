import { Injectable, Logger } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { isDefined } from 'twenty-shared/utils';
import { In } from 'typeorm';

import { ApplicationService } from 'src/engine/core-modules/application/application.service';
import { isUserAuthContext } from 'src/engine/core-modules/auth/guards/is-user-auth-context.guard';
import { type UserWorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { buildApplicationAuthContext } from 'src/engine/core-modules/auth/utils/build-application-auth-context.util';
import { DeleteRecordService } from 'src/engine/core-modules/record-crud/services/delete-record.service';
import { MergeManyRecordsService } from 'src/engine/core-modules/record-crud/services/merge-many-records.service';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';

type LeadName = { firstName?: string | null; lastName?: string | null };

type LeadIdentity = {
  id: string;
  name?: LeadName | null;
  phones?: { primaryPhoneNumber?: string | null } | null;
  assignedAgentId?: string | null;
};

type PendingLeadEdit = {
  name?: LeadName | null;
  phones?: { primaryPhoneNumber?: string | null } | null;
};

const MAX_ABSORBED_DUPLICATES_PER_LEAD = 5;

const normalizeNamePart = (namePart: string | null | undefined) =>
  (namePart ?? '').trim().toLowerCase();

const getFullName = (name: LeadName | null | undefined) =>
  `${normalizeNamePart(name?.firstName)} ${normalizeNamePart(name?.lastName)}`.trim();

// Call ingestion creates a lead per phone number before the agent does. When
// a user then creates or renumbers the same person, the earlier record is
// folded into theirs so its calls and lead source follow the policy.
@Injectable()
export class DuplicateLeadAbsorptionService {
  private readonly logger = new Logger(DuplicateLeadAbsorptionService.name);

  constructor(
    private readonly workspaceOrmManager: WorkspaceOrmManager,
    private readonly mergeManyRecordsService: MergeManyRecordsService,
    private readonly deleteRecordService: DeleteRecordService,
    private readonly applicationService: ApplicationService,
  ) {}

  async absorbDuplicatesIntoNewLeads({
    authContext,
    leadIds,
  }: {
    authContext: WorkspaceAuthContext;
    leadIds: string[];
  }): Promise<void> {
    if (!isUserAuthContext(authContext) || leadIds.length === 0) {
      return;
    }

    const leads = await this.findLeads({ authContext, leadIds });

    await this.absorbDuplicates({ authContext, leads });
  }

  // Runs before the edit is written, so the pending values decide the match
  async absorbDuplicatesBeforeLeadEdit({
    authContext,
    leadId,
    pendingEdit,
  }: {
    authContext: WorkspaceAuthContext;
    leadId: string;
    pendingEdit: PendingLeadEdit;
  }): Promise<void> {
    if (!isUserAuthContext(authContext)) {
      return;
    }

    const [storedLead] = await this.findLeads({
      authContext,
      leadIds: [leadId],
    });

    if (!isDefined(storedLead)) {
      return;
    }

    await this.absorbDuplicates({
      authContext,
      leads: [
        {
          ...storedLead,
          name: { ...storedLead.name, ...pendingEdit.name },
          phones: { ...storedLead.phones, ...pendingEdit.phones },
        },
      ],
    });
  }

  private async absorbDuplicates({
    authContext,
    leads,
  }: {
    authContext: UserWorkspaceAuthContext;
    leads: LeadIdentity[];
  }): Promise<void> {
    const duplicateLeadIdsByLeadId = await this.findAbsorbableDuplicateLeadIds({
      authContext,
      leads,
    });

    if (duplicateLeadIdsByLeadId.size === 0) {
      return;
    }

    const { workspaceCustomFlatApplication } =
      await this.applicationService.findWorkspaceTwentyStandardAndCustomApplicationOrThrow(
        { workspace: authContext.workspace },
      );

    // Merged by the workspace application, as an automation would: agents may
    // not delete leads, and every record merged here is one the caller could
    // already read and is free to take over.
    const mergeAuthContext = buildApplicationAuthContext({
      workspace: authContext.workspace,
      application: workspaceCustomFlatApplication,
    });

    for (const [leadId, duplicateLeadIds] of duplicateLeadIdsByLeadId) {
      const merge = { ids: [leadId, ...duplicateLeadIds], conflictPriorityIndex: 0 };

      // Previewed first, so a merge that would be refused announces nothing
      const mergePreview = await this.mergeManyRecordsService.execute({
        objectName: 'person',
        ...merge,
        dryRun: true,
        authContext: mergeAuthContext,
      });

      if (mergePreview.success) {
        await this.announceLeadsAsDeleted({
          leadIds: duplicateLeadIds,
          deleteAuthContext: mergeAuthContext,
        });
      }

      const mergeOutput = mergePreview.success
        ? await this.mergeManyRecordsService.execute({
            objectName: 'person',
            ...merge,
            authContext: mergeAuthContext,
          })
        : mergePreview;

      if (!mergeOutput.success) {
        this.logger.warn(
          `Could not absorb duplicate leads ${duplicateLeadIds.join(', ')} into ${leadId}: ${mergeOutput.error}`,
        );

        continue;
      }

      this.logger.log(
        `Absorbed duplicate leads ${duplicateLeadIds.join(', ')} into ${leadId}`,
      );
    }
  }

  // Systems mirroring the CRM archive a lead on its soft delete and ignore the
  // hard delete a merge performs. The merge only reads live records, so each
  // lead is soft-deleted for them and then restored without an event.
  private async announceLeadsAsDeleted({
    leadIds,
    deleteAuthContext,
  }: {
    leadIds: string[];
    deleteAuthContext: WorkspaceAuthContext;
  }): Promise<void> {
    const announcedLeadIds: string[] = [];

    for (const leadId of leadIds) {
      const deleteOutput = await this.deleteRecordService.execute({
        objectName: 'person',
        objectRecordId: leadId,
        soft: true,
        authContext: deleteAuthContext,
      });

      if (deleteOutput.success) {
        announcedLeadIds.push(leadId);
      }
    }

    if (announcedLeadIds.length === 0) {
      return;
    }

    await this.workspaceOrmManager.executeInWorkspaceContext(
      () =>
        // System undo of the soft delete just above; nothing reaches the caller
        this.workspaceOrmManager
          .getRepositoryWithoutPermissionChecks('person', {
            shouldSkipEventEmission: true,
          })
          .restore({ id: In(announcedLeadIds) }),
      buildSystemAuthContext(deleteAuthContext.workspace.id),
    );
  }

  // Requester-context read: only leads the caller may see are considered
  private findLeads({
    authContext,
    leadIds,
  }: {
    authContext: UserWorkspaceAuthContext;
    leadIds: string[];
  }): Promise<LeadIdentity[]> {
    return this.workspaceOrmManager.executeInWorkspaceContext(
      () =>
        this.workspaceOrmManager
          .getRepository<LeadIdentity>('person')
          .find({ where: { id: In(leadIds) } }),
      authContext,
    );
  }

  private async findAbsorbableDuplicateLeadIds({
    authContext,
    leads,
  }: {
    authContext: UserWorkspaceAuthContext;
    leads: LeadIdentity[];
  }): Promise<Map<string, string[]>> {
    const duplicateLeadIdsByLeadId = new Map<string, string[]>();
    const leadIds = new Set(leads.map(({ id }) => id));
    const phoneNumbers = [
      ...new Set(
        leads
          .map(({ phones }) => phones?.primaryPhoneNumber)
          .filter(isNonEmptyString),
      ),
    ];

    if (phoneNumbers.length === 0) {
      return duplicateLeadIdsByLeadId;
    }

    const leadsSharingPhone =
      await this.workspaceOrmManager.executeInWorkspaceContext(
        () =>
          this.workspaceOrmManager.getRepository<LeadIdentity>('person').find({
            where: { phones: { primaryPhoneNumber: In(phoneNumbers) } },
            order: { createdAt: 'ASC' },
          }),
        authContext,
      );

    // Each existing lead is absorbed once, even if two new leads match it
    const absorbedLeadIds = new Set<string>();

    for (const lead of leads) {
      const leadFullName = getFullName(lead.name);

      const duplicateLeadIds = leadsSharingPhone
        .filter((existingLead) => {
          // Leads from the same request are never merged into each other
          if (
            leadIds.has(existingLead.id) ||
            absorbedLeadIds.has(existingLead.id) ||
            existingLead.phones?.primaryPhoneNumber !==
              lead.phones?.primaryPhoneNumber
          ) {
            return false;
          }

          const existingLeadFullName = getFullName(existingLead.name);

          // A different name on the same number is a household member
          const isSamePerson =
            existingLeadFullName === '' ||
            existingLeadFullName === leadFullName;

          // Taking a lead from another agent is a reassignment, not a cleanup
          const isFreeToTakeOver =
            !isDefined(existingLead.assignedAgentId) ||
            existingLead.assignedAgentId === lead.assignedAgentId;

          return isSamePerson && isFreeToTakeOver;
        })
        .slice(0, MAX_ABSORBED_DUPLICATES_PER_LEAD)
        .map(({ id }) => id);

      if (duplicateLeadIds.length > 0) {
        duplicateLeadIds.forEach((id) => absorbedLeadIds.add(id));
        duplicateLeadIdsByLeadId.set(lead.id, duplicateLeadIds);
      }
    }

    return duplicateLeadIdsByLeadId;
  }
}

import { Test } from '@nestjs/testing';

import {
  type ApiKeyWorkspaceAuthContext,
  type UserWorkspaceAuthContext,
  type WorkspaceAuthContext,
} from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { ApplicationService } from 'src/engine/core-modules/application/application.service';
import { DeleteRecordService } from 'src/engine/core-modules/record-crud/services/delete-record.service';
import { MergeManyRecordsService } from 'src/engine/core-modules/record-crud/services/merge-many-records.service';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import { DuplicateLeadAbsorptionService } from 'src/modules/lead/services/duplicate-lead-absorption.service';

const WORKSPACE_ID = '20202020-1c25-4d02-bf25-6aeccf7ea419';
const NEW_LEAD_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SECOND_NEW_LEAD_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const EXISTING_LEAD_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MY_AGENT_PROFILE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const OTHER_AGENT_PROFILE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const WORKSPACE_APPLICATION_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const PHONE_NUMBER = '2025550143';

const USER_AUTH_CONTEXT = {
  type: 'user',
  workspace: { id: WORKSPACE_ID },
} as UserWorkspaceAuthContext;

const API_KEY_AUTH_CONTEXT = {
  type: 'apiKey',
  workspace: { id: WORKSPACE_ID },
  apiKey: { id: 'api-key-id' },
} as ApiKeyWorkspaceAuthContext;

type Lead = {
  id: string;
  name?: { firstName?: string | null; lastName?: string | null } | null;
  phones?: { primaryPhoneNumber?: string | null } | null;
  assignedAgentId?: string | null;
};

const EXISTING_NAMELESS_LEAD: Lead = {
  id: EXISTING_LEAD_ID,
  phones: { primaryPhoneNumber: PHONE_NUMBER },
};

const NEW_LEAD: Lead = {
  id: NEW_LEAD_ID,
  name: { firstName: 'Dana', lastName: 'Rivera' },
  phones: { primaryPhoneNumber: PHONE_NUMBER },
  assignedAgentId: MY_AGENT_PROFILE_ID,
};

const setup = async ({
  newLeads = [NEW_LEAD],
  leadsSharingPhone = [],
  mergeOutput = { success: true, message: 'merged' },
}: {
  newLeads?: Lead[];
  leadsSharingPhone?: Lead[];
  mergeOutput?: { success: boolean; message: string; error?: string };
}) => {
  // The service reads the requested leads by id, then every lead on their phones
  const find = jest.fn(async ({ where }: { where: { id?: unknown } }) =>
    'id' in where ? newLeads : [...newLeads, ...leadsSharingPhone],
  );
  const getRepository = jest.fn(() => ({ find }));
  const restore = jest.fn();
  const getRepositoryWithoutPermissionChecks = jest.fn(() => ({ restore }));
  const softDelete = jest.fn(async () => ({
    success: true,
    message: 'deleted',
  }));
  const executeInWorkspaceContext = jest.fn(
    async (callback: () => unknown, _authContext: WorkspaceAuthContext) =>
      callback(),
  );
  const merge = jest.fn(async () => mergeOutput);

  const module = await Test.createTestingModule({
    providers: [
      DuplicateLeadAbsorptionService,
      {
        provide: WorkspaceOrmManager,
        useValue: {
          getRepository,
          getRepositoryWithoutPermissionChecks,
          executeInWorkspaceContext,
        },
      },
      { provide: MergeManyRecordsService, useValue: { execute: merge } },
      { provide: DeleteRecordService, useValue: { execute: softDelete } },
      {
        provide: ApplicationService,
        useValue: {
          findWorkspaceTwentyStandardAndCustomApplicationOrThrow: jest.fn(
            async () => ({
              workspaceCustomFlatApplication: { id: WORKSPACE_APPLICATION_ID },
            }),
          ),
        },
      },
    ],
  }).compile();

  const service = module.get(DuplicateLeadAbsorptionService);

  const absorb = (authContext: WorkspaceAuthContext = USER_AUTH_CONTEXT) =>
    service.absorbDuplicatesIntoNewLeads({
      authContext,
      leadIds: newLeads.map(({ id }) => id),
    });

  return {
    service,
    absorb,
    merge,
    find,
    softDelete,
    restore,
    executeInWorkspaceContext,
  };
};

describe('DuplicateLeadAbsorptionService', () => {
  it('merges a nameless lead on the same phone into the new lead, as the workspace application', async () => {
    const { absorb, merge, executeInWorkspaceContext } = await setup({
      leadsSharingPhone: [EXISTING_NAMELESS_LEAD],
    });

    await absorb();

    expect(merge).toHaveBeenCalledTimes(2);
    expect(merge).toHaveBeenLastCalledWith(
      expect.objectContaining({
        objectName: 'person',
        ids: [NEW_LEAD_ID, EXISTING_LEAD_ID],
        conflictPriorityIndex: 0,
        authContext: expect.objectContaining({
          type: 'application',
          application: { id: WORKSPACE_APPLICATION_ID },
        }),
      }),
    );
    // Candidates are read with the caller's own permissions
    expect(executeInWorkspaceContext).toHaveBeenCalledWith(
      expect.any(Function),
      USER_AUTH_CONTEXT,
    );
  });

  it('merges a lead with the same name regardless of case and spacing', async () => {
    const { absorb, merge } = await setup({
      leadsSharingPhone: [
        {
          id: EXISTING_LEAD_ID,
          name: { firstName: ' dana', lastName: 'RIVERA ' },
          phones: { primaryPhoneNumber: PHONE_NUMBER },
          assignedAgentId: MY_AGENT_PROFILE_ID,
        },
      ],
    });

    await absorb();

    expect(merge).toHaveBeenCalledTimes(2);
  });

  it('leaves a lead with a different name alone, so household members can share a number', async () => {
    const { absorb, merge } = await setup({
      leadsSharingPhone: [
        {
          id: EXISTING_LEAD_ID,
          name: { firstName: 'Sam', lastName: 'Rivera' },
          phones: { primaryPhoneNumber: PHONE_NUMBER },
        },
      ],
    });

    await absorb();

    expect(merge).not.toHaveBeenCalled();
  });

  it("leaves another agent's lead alone", async () => {
    const { absorb, merge } = await setup({
      leadsSharingPhone: [
        {
          id: EXISTING_LEAD_ID,
          name: { firstName: 'Dana', lastName: 'Rivera' },
          phones: { primaryPhoneNumber: PHONE_NUMBER },
          assignedAgentId: OTHER_AGENT_PROFILE_ID,
        },
      ],
    });

    await absorb();

    expect(merge).not.toHaveBeenCalled();
  });

  it('does not look for duplicates when the new lead has no phone', async () => {
    const { absorb, merge, find } = await setup({
      newLeads: [{ ...NEW_LEAD, phones: { primaryPhoneNumber: '' } }],
    });

    await absorb();

    expect(find).toHaveBeenCalledTimes(1);
    expect(merge).not.toHaveBeenCalled();
  });

  it('does nothing for callers that are not users', async () => {
    const { absorb, merge, executeInWorkspaceContext } = await setup({
      leadsSharingPhone: [EXISTING_NAMELESS_LEAD],
    });

    await absorb(API_KEY_AUTH_CONTEXT);

    expect(executeInWorkspaceContext).not.toHaveBeenCalled();
    expect(merge).not.toHaveBeenCalled();
  });

  it('does not throw or announce a deletion when the merge would be refused', async () => {
    const { absorb, merge, softDelete } = await setup({
      leadsSharingPhone: [EXISTING_NAMELESS_LEAD],
      mergeOutput: { success: false, message: 'failed', error: 'refused' },
    });

    await expect(absorb()).resolves.toBeUndefined();
    expect(merge).toHaveBeenCalledTimes(1);
    expect(merge).toHaveBeenCalledWith(
      expect.objectContaining({ dryRun: true }),
    );
    expect(softDelete).not.toHaveBeenCalled();
  });

  it('soft-deletes the absorbed lead, restores it silently, then merges', async () => {
    const { absorb, merge, softDelete, restore } = await setup({
      leadsSharingPhone: [EXISTING_NAMELESS_LEAD],
    });

    await absorb();

    expect(softDelete).toHaveBeenCalledWith(
      expect.objectContaining({
        objectName: 'person',
        objectRecordId: EXISTING_LEAD_ID,
        soft: true,
      }),
    );
    expect(restore).toHaveBeenCalledTimes(1);
    expect(softDelete.mock.invocationCallOrder[0]).toBeLessThan(
      restore.mock.invocationCallOrder[0],
    );
    expect(restore.mock.invocationCallOrder[0]).toBeLessThan(
      merge.mock.invocationCallOrder[1],
    );
  });

  it('never merges two leads created in the same request into each other', async () => {
    const { absorb, merge } = await setup({
      newLeads: [NEW_LEAD, { ...NEW_LEAD, id: SECOND_NEW_LEAD_ID }],
    });

    await absorb();

    expect(merge).not.toHaveBeenCalled();
  });

  it('absorbs an existing lead once when two new leads match it', async () => {
    const { absorb, merge } = await setup({
      newLeads: [NEW_LEAD, { ...NEW_LEAD, id: SECOND_NEW_LEAD_ID }],
      leadsSharingPhone: [EXISTING_NAMELESS_LEAD],
    });

    await absorb();

    expect(merge).toHaveBeenCalledTimes(2);
    expect(merge).toHaveBeenCalledWith(
      expect.objectContaining({ ids: [NEW_LEAD_ID, EXISTING_LEAD_ID] }),
    );
  });

  it('merges a large group in chunks that fit the merge limit', async () => {
    const { service, merge, softDelete } = await setup({});
    const absorbedLeadIds = Array.from(
      { length: 10 },
      (_, index) =>
        `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    );

    const result = await service.mergeLeadsInto({
      workspace: USER_AUTH_CONTEXT.workspace,
      keptLeadId: NEW_LEAD_ID,
      absorbedLeadIds,
    });

    const realMerges = (
      merge.mock.calls as unknown as [{ ids: string[]; dryRun?: boolean }][]
    )
      .map(([params]) => params)
      .filter(({ dryRun }) => dryRun !== true);

    expect(realMerges.map(({ ids }) => ids.length)).toEqual([9, 3]);
    expect(realMerges.every(({ ids }) => ids[0] === NEW_LEAD_ID)).toBe(true);
    expect(softDelete).toHaveBeenCalledTimes(10);
    expect(result).toEqual({ absorbedLeadIds, failedLeadIds: [] });
  });

  it('matches on the phone number an edit is about to write', async () => {
    const { service, merge } = await setup({
      newLeads: [{ ...NEW_LEAD, phones: { primaryPhoneNumber: '' } }],
      leadsSharingPhone: [EXISTING_NAMELESS_LEAD],
    });

    await service.absorbDuplicatesBeforeLeadEdit({
      authContext: USER_AUTH_CONTEXT,
      leadId: NEW_LEAD_ID,
      pendingEdit: { phones: { primaryPhoneNumber: PHONE_NUMBER } },
    });

    expect(merge).toHaveBeenCalledWith(
      expect.objectContaining({ ids: [NEW_LEAD_ID, EXISTING_LEAD_ID] }),
    );
  });
});

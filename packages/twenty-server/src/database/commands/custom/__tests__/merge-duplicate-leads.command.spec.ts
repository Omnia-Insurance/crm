import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';

import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { MergeDuplicateLeadsCommand } from 'src/database/commands/custom/merge-duplicate-leads.command';
import { CoreEntityCacheService } from 'src/engine/core-entity-cache/services/core-entity-cache.service';
import { DuplicateLeadAbsorptionService } from 'src/modules/lead/services/duplicate-lead-absorption.service';

const WORKSPACE_ID = '20202020-1c25-4d02-bf25-6aeccf7ea419';

const buildRow = (id: string, phoneNumber: string, createdAt: string) => ({
  id,
  phoneNumber,
  firstName: 'Dana',
  lastName: 'Rivera',
  assignedAgentId: null,
  createdAt: new Date(createdAt),
});

const ROWS = [
  buildRow('lead-a-old', '2025550101', '2026-01-01T00:00:00Z'),
  buildRow('lead-a-new', '2025550101', '2026-02-01T00:00:00Z'),
  buildRow('lead-b-old', '2025550102', '2026-01-02T00:00:00Z'),
  buildRow('lead-b-new', '2025550102', '2026-02-02T00:00:00Z'),
];

const setup = async () => {
  const query = jest.fn(async () => ROWS);
  const mergeLeadsInto = jest.fn(
    async ({ absorbedLeadIds }: { absorbedLeadIds: string[] }) => ({
      absorbedLeadIds,
      failedLeadIds: [],
    }),
  );
  const getCachedEntity = jest.fn(async () => ({ id: WORKSPACE_ID }));

  const module = await Test.createTestingModule({
    providers: [
      MergeDuplicateLeadsCommand,
      { provide: WorkspaceIteratorService, useValue: {} },
      { provide: DuplicateLeadAbsorptionService, useValue: { mergeLeadsInto } },
      { provide: CoreEntityCacheService, useValue: { get: getCachedEntity } },
      { provide: getDataSourceToken(), useValue: { query } },
    ],
  }).compile();

  const command = module.get(MergeDuplicateLeadsCommand);

  const run = (options: Record<string, unknown>) =>
    command.runOnWorkspace({
      workspaceId: WORKSPACE_ID,
      options,
      index: 0,
      total: 1,
    });

  return { run, mergeLeadsInto };
};

describe('MergeDuplicateLeadsCommand', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const runToCompletion = async (runPromise: Promise<void>) => {
    await jest.runAllTimersAsync();
    await runPromise;
  };

  it('merges nothing on a dry run', async () => {
    const { run, mergeLeadsInto } = await setup();

    await runToCompletion(run({ dryRun: true }));

    expect(mergeLeadsInto).not.toHaveBeenCalled();
  });

  it('keeps the oldest lead on each number', async () => {
    const { run, mergeLeadsInto } = await setup();

    await runToCompletion(run({ delayMs: 1 }));

    expect(mergeLeadsInto).toHaveBeenCalledTimes(2);
    expect(mergeLeadsInto).toHaveBeenCalledWith(
      expect.objectContaining({
        keptLeadId: 'lead-a-old',
        absorbedLeadIds: ['lead-a-new'],
      }),
    );
    expect(mergeLeadsInto).toHaveBeenCalledWith(
      expect.objectContaining({
        keptLeadId: 'lead-b-old',
        absorbedLeadIds: ['lead-b-new'],
      }),
    );
  });

  it('stops after the limit, oldest numbers first', async () => {
    const { run, mergeLeadsInto } = await setup();

    await runToCompletion(run({ limit: 1 }));

    expect(mergeLeadsInto).toHaveBeenCalledTimes(1);
    expect(mergeLeadsInto).toHaveBeenCalledWith(
      expect.objectContaining({ keptLeadId: 'lead-a-old' }),
    );
  });
});

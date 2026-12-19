import { getDataSourceToken } from '@nestjs/typeorm';
import { Test } from '@nestjs/testing';

import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { OmniaSetAsideRelationSubFieldColumnsCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1798100004000-omnia-set-aside-relation-sub-field-columns.command';
import { SET_ASIDE_SUB_FIELD_COLUMN_DELETED_AT } from 'src/database/commands/upgrade-version-command/omnia/relation-sub-field-columns/constants/set-aside-sub-field-column-deleted-at.constant';
import { WorkspaceCacheService } from 'src/engine/workspace-cache/services/workspace-cache.service';

const WORKSPACE_ID = '20202020-0000-0000-0000-000000000001';

const setup = async (liveSubFieldColumnCount: number) => {
  const query = jest.fn(async (sql: string, _parameters?: unknown[]) =>
    sql.startsWith('SELECT') ? [{ count: liveSubFieldColumnCount }] : [],
  );
  const invalidateAndRecompute = jest.fn();

  const module = await Test.createTestingModule({
    providers: [
      OmniaSetAsideRelationSubFieldColumnsCommand,
      { provide: WorkspaceIteratorService, useValue: {} },
      { provide: getDataSourceToken(), useValue: { query } },
      { provide: WorkspaceCacheService, useValue: { invalidateAndRecompute } },
    ],
  }).compile();

  const command = module.get(OmniaSetAsideRelationSubFieldColumnsCommand);

  const run = (dryRun = false) =>
    command.runOnWorkspace({
      workspaceId: WORKSPACE_ID,
      options: { dryRun },
      index: 0,
      total: 1,
    });

  const updateCalls = () =>
    query.mock.calls.filter(([sql]) => sql.startsWith('UPDATE'));

  return { run, updateCalls, invalidateAndRecompute };
};

describe('OmniaSetAsideRelationSubFieldColumnsCommand', () => {
  it('soft-deletes live sub-field columns with the set-aside marker', async () => {
    const { run, updateCalls, invalidateAndRecompute } = await setup(40);

    await run();

    expect(updateCalls()).toHaveLength(1);
    expect(updateCalls()[0][1]).toEqual([
      WORKSPACE_ID,
      SET_ASIDE_SUB_FIELD_COLUMN_DELETED_AT,
    ]);
    expect(invalidateAndRecompute).toHaveBeenCalledWith(WORKSPACE_ID, [
      'flatViewFieldMaps',
    ]);
  });

  it('changes nothing on a dry run', async () => {
    const { run, updateCalls } = await setup(40);

    await run(true);

    expect(updateCalls()).toHaveLength(0);
  });

  it('is a no-op without sub-field columns', async () => {
    const { run, updateCalls, invalidateAndRecompute } = await setup(0);

    await run();

    expect(updateCalls()).toHaveLength(0);
    expect(invalidateAndRecompute).not.toHaveBeenCalled();
  });
});

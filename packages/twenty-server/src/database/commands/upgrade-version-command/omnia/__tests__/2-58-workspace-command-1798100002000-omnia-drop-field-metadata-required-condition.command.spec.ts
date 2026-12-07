import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';

import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { OmniaDropFieldMetadataRequiredConditionCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1798100002000-omnia-drop-field-metadata-required-condition.command';

const DROP_SQL =
  'ALTER TABLE "core"."fieldMetadata" DROP COLUMN IF EXISTS "requiredCondition"';

const setup = async (columnExists: boolean) => {
  const query = jest.fn(async (sql: string) =>
    sql.startsWith('SELECT') ? [{ exists: columnExists }] : [],
  );

  const module = await Test.createTestingModule({
    providers: [
      OmniaDropFieldMetadataRequiredConditionCommand,
      { provide: WorkspaceIteratorService, useValue: {} },
      { provide: getDataSourceToken(), useValue: { query } },
    ],
  }).compile();

  const command = module.get(OmniaDropFieldMetadataRequiredConditionCommand);

  const run = (dryRun = false) =>
    command.runOnWorkspace({
      workspaceId: '20202020-0000-0000-0000-000000000001',
      options: { dryRun },
      index: 0,
      total: 1,
    });

  return { run, query };
};

describe('OmniaDropFieldMetadataRequiredConditionCommand', () => {
  it('drops the retired column when it exists', async () => {
    const { run, query } = await setup(true);

    await run();

    expect(query).toHaveBeenCalledWith(DROP_SQL);
  });

  it('changes nothing on a dry run', async () => {
    const { run, query } = await setup(true);

    await run(true);

    expect(query).not.toHaveBeenCalledWith(DROP_SQL);
  });

  it('is a no-op once the column is gone', async () => {
    const { run, query } = await setup(false);

    await run();

    expect(query).toHaveBeenCalledTimes(1);
  });
});

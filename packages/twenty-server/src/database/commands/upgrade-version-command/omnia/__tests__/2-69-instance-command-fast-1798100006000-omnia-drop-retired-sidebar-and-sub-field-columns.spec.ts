import { DataSource } from 'typeorm';

import { OmniaDropRetiredSidebarAndSubFieldColumnsFastInstanceCommand } from 'src/database/commands/upgrade-version-command/omnia/2-69-instance-command-fast-1798100006000-omnia-drop-retired-sidebar-and-sub-field-columns';
import { getRegisteredInstanceCommandMetadata } from 'src/engine/core-modules/upgrade/decorators/registered-instance-command.decorator';

const buildQueryRunner = () => {
  const query = jest.fn().mockResolvedValue(undefined);
  const queryRunner = new DataSource({ type: 'postgres' }).createQueryRunner();

  queryRunner.query = query;

  return { queryRunner, query };
};

describe('OmniaDropRetiredSidebarAndSubFieldColumnsFastInstanceCommand', () => {
  const command =
    new OmniaDropRetiredSidebarAndSubFieldColumnsFastInstanceCommand();

  it('runs as a fast 2.69 instance command, after the 2.59 lookup conversion', () => {
    expect(
      getRegisteredInstanceCommandMetadata(
        OmniaDropRetiredSidebarAndSubFieldColumnsFastInstanceCommand,
      ),
    ).toEqual({ version: '2.69.0', timestamp: 1798100006000, type: 'fast' });
  });

  it('drops the three retired columns idempotently', async () => {
    const { queryRunner, query } = buildQueryRunner();

    await command.up(queryRunner);

    expect(query.mock.calls.map((call) => call[0] as string)).toEqual([
      'ALTER TABLE "core"."role" DROP COLUMN IF EXISTS "showAllObjectsInSidebar"',
      'ALTER TABLE "core"."objectPermission" DROP COLUMN IF EXISTS "showInSidebar"',
      'ALTER TABLE "core"."viewField" DROP COLUMN IF EXISTS "subFieldName"',
    ]);
  });

  it('restores the columns on down', async () => {
    const { queryRunner, query } = buildQueryRunner();

    await command.down(queryRunner);

    expect(query).toHaveBeenCalledTimes(3);
  });
});

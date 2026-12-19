import { type QueryRunner } from 'typeorm';

import { RegisteredInstanceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-instance-command.decorator';
import { type FastInstanceCommand } from 'src/engine/core-modules/upgrade/interfaces/fast-instance-command.interface';

// The role sidebar (contract C4) gave way to upstream's customizable sidebar, and sub-field
// columns (C6) were rebuilt as lookup columns by the 2.59 Omnia step; nothing reads these columns.
// down restores the columns only, not their values.
@RegisteredInstanceCommand('2.69.0', 1798100006000)
export class OmniaDropRetiredSidebarAndSubFieldColumnsFastInstanceCommand implements FastInstanceCommand {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "core"."role" DROP COLUMN IF EXISTS "showAllObjectsInSidebar"',
    );
    await queryRunner.query(
      'ALTER TABLE "core"."objectPermission" DROP COLUMN IF EXISTS "showInSidebar"',
    );
    await queryRunner.query(
      'ALTER TABLE "core"."viewField" DROP COLUMN IF EXISTS "subFieldName"',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "core"."viewField" ADD COLUMN IF NOT EXISTS "subFieldName" character varying',
    );
    await queryRunner.query(
      'ALTER TABLE "core"."objectPermission" ADD COLUMN IF NOT EXISTS "showInSidebar" boolean',
    );
    await queryRunner.query(
      'ALTER TABLE "core"."role" ADD COLUMN IF NOT EXISTS "showAllObjectsInSidebar" boolean NOT NULL DEFAULT true',
    );
  }
}

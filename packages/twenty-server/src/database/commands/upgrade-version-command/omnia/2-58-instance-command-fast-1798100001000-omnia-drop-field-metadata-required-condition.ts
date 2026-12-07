import { type QueryRunner } from 'typeorm';

import { RegisteredInstanceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-instance-command.decorator';
import { type FastInstanceCommand } from 'src/engine/core-modules/upgrade/interfaces/fast-instance-command.interface';

// Required fields are Twenty validation rules now; the Omnia-only column is retired.
@RegisteredInstanceCommand('2.58.0', 1798100001000)
export class OmniaDropFieldMetadataRequiredConditionFastInstanceCommand implements FastInstanceCommand {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "core"."fieldMetadata" DROP COLUMN IF EXISTS "requiredCondition"',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "core"."fieldMetadata" ADD COLUMN IF NOT EXISTS "requiredCondition" jsonb',
    );
  }
}

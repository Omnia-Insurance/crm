import { type QueryRunner } from 'typeorm';

import { OmniaDropFieldMetadataRequiredConditionFastInstanceCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-instance-command-fast-1798100001000-omnia-drop-field-metadata-required-condition';

describe('OmniaDropFieldMetadataRequiredConditionFastInstanceCommand', () => {
  const buildQueryRunner = () => {
    const query = jest.fn();

    return { query, queryRunner: { query } as unknown as QueryRunner };
  };

  it('drops the requiredCondition column from field metadata', async () => {
    const { query, queryRunner } = buildQueryRunner();

    await new OmniaDropFieldMetadataRequiredConditionFastInstanceCommand().up(
      queryRunner,
    );

    expect(query).toHaveBeenCalledWith(
      'ALTER TABLE "core"."fieldMetadata" DROP COLUMN IF EXISTS "requiredCondition"',
    );
  });

  it('restores an empty column on down', async () => {
    const { query, queryRunner } = buildQueryRunner();

    await new OmniaDropFieldMetadataRequiredConditionFastInstanceCommand().down(
      queryRunner,
    );

    expect(query).toHaveBeenCalledWith(
      'ALTER TABLE "core"."fieldMetadata" ADD COLUMN IF NOT EXISTS "requiredCondition" jsonb',
    );
  });
});

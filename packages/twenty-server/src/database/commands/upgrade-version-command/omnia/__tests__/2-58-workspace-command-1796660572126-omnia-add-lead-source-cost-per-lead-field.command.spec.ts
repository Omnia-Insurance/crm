import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';

import { FieldMetadataType } from 'twenty-shared/types';

import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { OmniaAddLeadSourceCostPerLeadFieldCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1796660572126-omnia-add-lead-source-cost-per-lead-field.command';
import { FieldMetadataService } from 'src/engine/metadata-modules/field-metadata/services/field-metadata.service';

const WORKSPACE_ID = '20202020-0000-0000-0000-000000000001';
const LEAD_SOURCE_OBJECT_ID = '20202020-0000-0000-0000-0000000000b1';

const setup = async ({
  leadSourceObjects,
}: {
  leadSourceObjects: { id: string; hasCostPerLead: boolean }[];
}) => {
  const query = jest.fn(async () => leadSourceObjects);
  const createManyFields = jest.fn();

  const module = await Test.createTestingModule({
    providers: [
      OmniaAddLeadSourceCostPerLeadFieldCommand,
      { provide: WorkspaceIteratorService, useValue: {} },
      { provide: FieldMetadataService, useValue: { createManyFields } },
      { provide: getDataSourceToken(), useValue: { query } },
    ],
  }).compile();

  const command = module.get(OmniaAddLeadSourceCostPerLeadFieldCommand);

  const run = (dryRun = false) =>
    command.runOnWorkspace({
      workspaceId: WORKSPACE_ID,
      options: { dryRun },
      index: 0,
      total: 1,
    });

  return { run, createManyFields };
};

describe('OmniaAddLeadSourceCostPerLeadFieldCommand', () => {
  it('creates a nullable currency field named costPerLead on leadSource', async () => {
    const { run, createManyFields } = await setup({
      leadSourceObjects: [
        { id: LEAD_SOURCE_OBJECT_ID, hasCostPerLead: false },
      ],
    });

    await run();

    expect(createManyFields).toHaveBeenCalledTimes(1);
    expect(createManyFields).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      createFieldInputs: [
        expect.objectContaining({
          objectMetadataId: LEAD_SOURCE_OBJECT_ID,
          type: FieldMetadataType.CURRENCY,
          name: 'costPerLead',
          isNullable: true,
        }),
      ],
    });
  });

  it('creates nothing on a dry run', async () => {
    const { run, createManyFields } = await setup({
      leadSourceObjects: [
        { id: LEAD_SOURCE_OBJECT_ID, hasCostPerLead: false },
      ],
    });

    await run(true);

    expect(createManyFields).not.toHaveBeenCalled();
  });

  it('is a no-op once the field exists', async () => {
    const { run, createManyFields } = await setup({
      leadSourceObjects: [{ id: LEAD_SOURCE_OBJECT_ID, hasCostPerLead: true }],
    });

    await run();

    expect(createManyFields).not.toHaveBeenCalled();
  });

  it('skips workspaces without a leadSource object', async () => {
    const { run, createManyFields } = await setup({ leadSourceObjects: [] });

    await run();

    expect(createManyFields).not.toHaveBeenCalled();
  });
});

import { Test } from '@nestjs/testing';

import { FileFolder } from 'twenty-shared/types';

import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { OmniaDropReconciliationCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1798100003000-omnia-drop-reconciliation.command';
import { FileStorageService } from 'src/engine/core-modules/file-storage/services/file-storage.service';
import { ObjectMetadataService } from 'src/engine/metadata-modules/object-metadata/object-metadata.service';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import { WorkspaceCacheService } from 'src/engine/workspace-cache/services/workspace-cache.service';
import { WorkspaceMigrationValidateBuildAndRunService } from 'src/engine/workspace-manager/workspace-migration/services/workspace-migration-validate-build-and-run-service';

const WORKSPACE_ID = '20202020-0000-0000-0000-000000000001';
const RECONCILIATION_PERMISSION_FLAG_UNIVERSAL_IDENTIFIER =
  '091125f0-bdb5-4c67-944f-8c4c66de4a76';

const buildObject = (nameSingular: string) => ({
  id: `${nameSingular}-id`,
  universalIdentifier: `${nameSingular}-universal-identifier`,
  nameSingular,
});

const ALL_RECONCILIATION_OBJECTS = [
  'carrierConfig',
  'reconciliation',
  'reconciliationDecisionRule',
  'reviewItem',
].map(buildObject);

const RECONCILIATION_PERMISSION_FLAG = {
  id: 'reconciliation-flag-id',
  universalIdentifier: RECONCILIATION_PERMISSION_FLAG_UNIVERSAL_IDENTIFIER,
};

const toMaps = <TEntity extends { universalIdentifier: string }>(
  entities: TEntity[],
) => ({
  byUniversalIdentifier: Object.fromEntries(
    entities.map((entity) => [entity.universalIdentifier, entity]),
  ),
  universalIdentifierById: {},
  universalIdentifiersByApplicationId: {},
});

const setup = async ({
  objects = ALL_RECONCILIATION_OBJECTS,
  attachments = [
    { id: 'attachment-1', file: [{ fileId: 'file-1' }] },
    { id: 'attachment-2', file: [{ fileId: 'file-2' }, { fileId: 'file-3' }] },
  ],
  permissionFlags = [RECONCILIATION_PERMISSION_FLAG],
  rolePermissionFlags = [
    {
      id: 'grant-id',
      universalIdentifier: 'grant-universal-identifier',
      permissionFlagId: RECONCILIATION_PERMISSION_FLAG.id,
    },
    {
      id: 'other-grant-id',
      universalIdentifier: 'other-grant-universal-identifier',
      permissionFlagId: 'other-flag-id',
    },
  ],
}: {
  objects?: ReturnType<typeof buildObject>[];
  attachments?: { id: string; file: { fileId?: string }[] | null }[];
  permissionFlags?: (typeof RECONCILIATION_PERMISSION_FLAG)[];
  rolePermissionFlags?: {
    id: string;
    universalIdentifier: string;
    permissionFlagId: string;
  }[];
} = {}) => {
  const getOrRecompute = jest.fn(async () => ({
    flatObjectMetadataMaps: toMaps(objects),
    flatPermissionFlagMaps: toMaps(permissionFlags),
    flatRolePermissionFlagMaps: toMaps(rolePermissionFlags),
  }));
  const deleteOneObject = jest.fn();
  const find = jest.fn(async () => attachments);
  const deleteAttachments = jest.fn();
  const deleteByFileId = jest.fn<
    Promise<void>,
    [{ fileId: string; workspaceId: string; fileFolder: FileFolder }]
  >(async () => undefined);
  const validateBuildAndRunLegacyWorkspaceMigration = jest.fn(async () => ({
    status: 'success',
  }));

  const module = await Test.createTestingModule({
    providers: [
      OmniaDropReconciliationCommand,
      { provide: WorkspaceIteratorService, useValue: {} },
      { provide: WorkspaceCacheService, useValue: { getOrRecompute } },
      { provide: ObjectMetadataService, useValue: { deleteOneObject } },
      {
        provide: WorkspaceOrmManager,
        useValue: {
          getRepositoryWithoutPermissionChecks: () => ({
            find,
            delete: deleteAttachments,
          }),
        },
      },
      { provide: FileStorageService, useValue: { deleteByFileId } },
      {
        provide: WorkspaceMigrationValidateBuildAndRunService,
        useValue: { validateBuildAndRunLegacyWorkspaceMigration },
      },
    ],
  }).compile();

  const command = module.get(OmniaDropReconciliationCommand);

  const run = (dryRun = false) =>
    command.runOnWorkspace({
      workspaceId: WORKSPACE_ID,
      options: { dryRun },
      index: 0,
      total: 1,
    });

  return {
    run,
    deleteOneObject,
    find,
    deleteAttachments,
    deleteByFileId,
    validateBuildAndRunLegacyWorkspaceMigration,
  };
};

describe('OmniaDropReconciliationCommand', () => {
  it('destroys the carrier files before deleting the objects, children first', async () => {
    const { run, deleteOneObject, deleteAttachments, deleteByFileId } =
      await setup();

    await run();

    expect(deleteByFileId.mock.calls.map(([args]) => args)).toEqual(
      ['file-1', 'file-2', 'file-3'].map((fileId) => ({
        fileId,
        workspaceId: WORKSPACE_ID,
        fileFolder: FileFolder.FilesField,
      })),
    );
    expect(deleteAttachments).toHaveBeenCalledWith([
      'attachment-1',
      'attachment-2',
    ]);
    expect(
      deleteOneObject.mock.calls.map(([args]) => args.deleteObjectInput.id),
    ).toEqual([
      'reviewItem-id',
      'reconciliationDecisionRule-id',
      'reconciliation-id',
      'carrierConfig-id',
    ]);
    expect(deleteAttachments.mock.invocationCallOrder[0]).toBeLessThan(
      deleteOneObject.mock.invocationCallOrder[0],
    );
  });

  it('deletes the RECONCILIATION flag and only its role grants', async () => {
    const { run, validateBuildAndRunLegacyWorkspaceMigration } = await setup();

    await run();

    expect(validateBuildAndRunLegacyWorkspaceMigration).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WORKSPACE_ID,
        allFlatEntityOperationByMetadataName: {
          rolePermissionFlag: {
            flatEntityToCreate: [],
            flatEntityToDelete: [
              expect.objectContaining({ id: 'grant-id' }),
            ],
            flatEntityToUpdate: [],
          },
          permissionFlag: {
            flatEntityToCreate: [],
            flatEntityToDelete: [RECONCILIATION_PERMISSION_FLAG],
            flatEntityToUpdate: [],
          },
        },
      }),
    );
  });

  it('keeps going when a stored file is already gone', async () => {
    const { run, deleteByFileId, deleteAttachments, deleteOneObject } =
      await setup();

    deleteByFileId.mockRejectedValueOnce(new Error('not found'));

    await run();

    expect(deleteByFileId).toHaveBeenCalledTimes(3);
    expect(deleteAttachments).toHaveBeenCalled();
    expect(deleteOneObject).toHaveBeenCalledTimes(4);
  });

  it('changes nothing on a dry run', async () => {
    const {
      run,
      deleteOneObject,
      deleteAttachments,
      deleteByFileId,
      validateBuildAndRunLegacyWorkspaceMigration,
    } = await setup();

    await run(true);

    expect(deleteByFileId).not.toHaveBeenCalled();
    expect(deleteAttachments).not.toHaveBeenCalled();
    expect(deleteOneObject).not.toHaveBeenCalled();
    expect(validateBuildAndRunLegacyWorkspaceMigration).not.toHaveBeenCalled();
  });

  it('is a no-op once reconciliation is gone', async () => {
    const {
      run,
      find,
      deleteOneObject,
      validateBuildAndRunLegacyWorkspaceMigration,
    } = await setup({
      objects: [buildObject('person')],
      permissionFlags: [],
      rolePermissionFlags: [],
    });

    await run();

    expect(find).not.toHaveBeenCalled();
    expect(deleteOneObject).not.toHaveBeenCalled();
    expect(validateBuildAndRunLegacyWorkspaceMigration).not.toHaveBeenCalled();
  });
});

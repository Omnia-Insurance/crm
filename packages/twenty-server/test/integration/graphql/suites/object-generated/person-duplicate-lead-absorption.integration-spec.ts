import { createManyOperationFactory } from 'test/integration/graphql/utils/create-many-operation-factory.util';
import { createOneOperationFactory } from 'test/integration/graphql/utils/create-one-operation-factory.util';
import { findOneOperationFactory } from 'test/integration/graphql/utils/find-one-operation-factory.util';
import { makeGraphqlApiRequest } from 'test/integration/graphql/utils/make-graphql-api-request.util';
import { updateOneOperationFactory } from 'test/integration/graphql/utils/update-one-operation-factory.util';
import { deleteRecordsByIds } from 'test/integration/utils/delete-records-by-ids';

const buildPhones = (primaryPhoneNumber: string) => ({
  primaryPhoneNumber,
  primaryPhoneCallingCode: '+1',
  primaryPhoneCountryCode: 'US',
});

const createPerson = async (data: object, token?: string) => {
  const response = await makeGraphqlApiRequest(
    createOneOperationFactory({
      objectMetadataSingularName: 'person',
      gqlFields: 'id',
      data,
    }),
    token,
  );

  expect(response.body.errors).toBeUndefined();

  return response.body.data.createPerson.id as string;
};

const findPerson = async (id: string) => {
  const response = await makeGraphqlApiRequest(
    findOneOperationFactory({
      objectMetadataSingularName: 'person',
      gqlFields: 'id jobTitle name { firstName lastName }',
      filter: { id: { eq: id } },
    }),
  );

  return response.body.data?.person ?? null;
};

const createTaskOnPerson = async (personId: string) => {
  const taskResponse = await makeGraphqlApiRequest(
    createOneOperationFactory({
      objectMetadataSingularName: 'task',
      gqlFields: 'id',
      data: { title: 'Follow up' },
    }),
  );

  expect(taskResponse.body.errors).toBeUndefined();

  const taskTargetResponse = await makeGraphqlApiRequest(
    createOneOperationFactory({
      objectMetadataSingularName: 'taskTarget',
      gqlFields: 'id',
      data: {
        taskId: taskResponse.body.data.createTask.id,
        targetPersonId: personId,
      },
    }),
  );

  expect(taskTargetResponse.body.errors).toBeUndefined();

  return taskTargetResponse.body.data.createTaskTarget.id as string;
};

const findTaskTarget = async (id: string) => {
  const response = await makeGraphqlApiRequest(
    findOneOperationFactory({
      objectMetadataSingularName: 'taskTarget',
      gqlFields: 'id targetPersonId deletedAt',
      filter: { id: { eq: id } },
    }),
  );

  return response.body.data?.taskTarget ?? null;
};

describe('duplicate lead absorption on create (integration)', () => {
  const createdPersonIds: string[] = [];

  afterAll(async () => {
    await deleteRecordsByIds('person', createdPersonIds);
  });

  it('folds a nameless lead on the same phone into the lead a member creates', async () => {
    // An API key stands in for ingestion: no absorption runs for it
    const shellLeadId = await createPerson(
      {
        phones: buildPhones('2025550143'),
        jobTitle: 'From the earlier record',
      },
      API_KEY_ACCESS_TOKEN,
    );
    const taskTargetId = await createTaskOnPerson(shellLeadId);
    const newLeadId = await createPerson(
      {
        name: { firstName: 'Dana', lastName: 'Rivera' },
        phones: buildPhones('2025550143'),
      },
      APPLE_JONY_MEMBER_ACCESS_TOKEN,
    );

    createdPersonIds.push(shellLeadId, newLeadId);

    // Records linked to the earlier lead follow it and stay live
    expect(await findTaskTarget(taskTargetId)).toMatchObject({
      targetPersonId: newLeadId,
      deletedAt: null,
    });
    expect(await findPerson(shellLeadId)).toBeNull();
    expect(await findPerson(newLeadId)).toMatchObject({
      id: newLeadId,
      jobTitle: 'From the earlier record',
      name: { firstName: 'Dana', lastName: 'Rivera' },
    });
  });

  it('keeps both leads when the names differ', async () => {
    const existingLeadId = await createPerson(
      {
        name: { firstName: 'Sam', lastName: 'Rivera' },
        phones: buildPhones('2025550144'),
      },
      API_KEY_ACCESS_TOKEN,
    );
    const newLeadId = await createPerson(
      {
        name: { firstName: 'Dana', lastName: 'Rivera' },
        phones: buildPhones('2025550144'),
      },
      APPLE_JONY_MEMBER_ACCESS_TOKEN,
    );

    createdPersonIds.push(existingLeadId, newLeadId);

    expect(await findPerson(existingLeadId)).toMatchObject({
      id: existingLeadId,
    });
    expect(await findPerson(newLeadId)).toMatchObject({ id: newLeadId });
  });

  it('folds an existing lead into one created in bulk', async () => {
    const shellLeadId = await createPerson(
      {
        phones: buildPhones('2025550145'),
        jobTitle: 'From the earlier record',
      },
      API_KEY_ACCESS_TOKEN,
    );

    const response = await makeGraphqlApiRequest(
      createManyOperationFactory({
        objectMetadataSingularName: 'person',
        objectMetadataPluralName: 'people',
        gqlFields: 'id',
        data: [
          {
            name: { firstName: 'Lee', lastName: 'Okafor' },
            phones: buildPhones('2025550145'),
          },
          { name: { firstName: 'Ana', lastName: 'Silva' } },
        ],
      }),
      APPLE_JONY_MEMBER_ACCESS_TOKEN,
    );

    expect(response.body.errors).toBeUndefined();

    const [matchingLeadId, unrelatedLeadId] =
      response.body.data.createPeople.map(({ id }: { id: string }) => id);

    createdPersonIds.push(shellLeadId, matchingLeadId, unrelatedLeadId);

    expect(await findPerson(shellLeadId)).toBeNull();
    expect(await findPerson(matchingLeadId)).toMatchObject({
      jobTitle: 'From the earlier record',
    });
    expect(await findPerson(unrelatedLeadId)).toMatchObject({
      id: unrelatedLeadId,
    });
  });

  it('folds an existing lead in when an edit gives a lead its phone number', async () => {
    const shellLeadId = await createPerson(
      {
        phones: buildPhones('2025550146'),
        jobTitle: 'From the earlier record',
      },
      API_KEY_ACCESS_TOKEN,
    );
    const editedLeadId = await createPerson(
      { name: { firstName: 'Mo', lastName: 'Haddad' } },
      APPLE_JONY_MEMBER_ACCESS_TOKEN,
    );

    createdPersonIds.push(shellLeadId, editedLeadId);

    const response = await makeGraphqlApiRequest(
      updateOneOperationFactory({
        objectMetadataSingularName: 'person',
        gqlFields: 'id',
        recordId: editedLeadId,
        data: { phones: buildPhones('2025550146') },
      }),
      APPLE_JONY_MEMBER_ACCESS_TOKEN,
    );

    expect(response.body.errors).toBeUndefined();
    expect(await findPerson(shellLeadId)).toBeNull();
    expect(await findPerson(editedLeadId)).toMatchObject({
      jobTitle: 'From the earlier record',
      name: { firstName: 'Mo', lastName: 'Haddad' },
    });
  });
});

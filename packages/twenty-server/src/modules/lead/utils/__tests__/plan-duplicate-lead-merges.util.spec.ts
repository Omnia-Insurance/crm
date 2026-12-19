import {
  type DuplicateLeadCandidate,
  planDuplicateLeadMerges,
} from 'src/modules/lead/utils/plan-duplicate-lead-merges.util';

const buildCandidate = (
  overrides: Partial<DuplicateLeadCandidate> & { id: string },
): DuplicateLeadCandidate => ({
  phoneNumber: '2025550143',
  fullName: '',
  assignedAgentId: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  ...overrides,
});

describe('planDuplicateLeadMerges', () => {
  it('keeps the oldest lead and absorbs the rest when the group is one person', () => {
    const plan = planDuplicateLeadMerges({
      maxGroupSize: 25,
      candidates: [
        buildCandidate({
          id: 'lead-newer',
          fullName: 'dana rivera',
          assignedAgentId: 'agent-1',
          createdAt: new Date('2026-03-01T00:00:00Z'),
        }),
        buildCandidate({ id: 'lead-oldest' }),
        buildCandidate({
          id: 'lead-middle',
          fullName: 'dana rivera',
          createdAt: new Date('2026-02-01T00:00:00Z'),
        }),
      ],
    });

    expect(plan.merges).toEqual([
      {
        keptLeadId: 'lead-oldest',
        absorbedLeadIds: ['lead-middle', 'lead-newer'],
      },
    ]);
  });

  it('leaves a number alone when its leads carry different names', () => {
    const plan = planDuplicateLeadMerges({
      maxGroupSize: 25,
      candidates: [
        buildCandidate({ id: 'lead-a', fullName: 'dana rivera' }),
        buildCandidate({ id: 'lead-b', fullName: 'sam rivera' }),
      ],
    });

    expect(plan.merges).toEqual([]);
    expect(plan.skippedForDifferentNames).toBe(1);
  });

  it('leaves a number alone when its leads belong to different agents', () => {
    const plan = planDuplicateLeadMerges({
      maxGroupSize: 25,
      candidates: [
        buildCandidate({ id: 'lead-a', assignedAgentId: 'agent-1' }),
        buildCandidate({ id: 'lead-b', assignedAgentId: 'agent-2' }),
      ],
    });

    expect(plan.merges).toEqual([]);
    expect(plan.skippedForDifferentAgents).toBe(1);
  });

  it('leaves groups larger than the cap alone', () => {
    const plan = planDuplicateLeadMerges({
      maxGroupSize: 2,
      candidates: ['lead-a', 'lead-b', 'lead-c'].map((id) =>
        buildCandidate({ id }),
      ),
    });

    expect(plan.merges).toEqual([]);
    expect(plan.skippedForGroupSize).toBe(1);
  });

  it('ignores numbers with a single lead and leads without a number', () => {
    const plan = planDuplicateLeadMerges({
      maxGroupSize: 25,
      candidates: [
        buildCandidate({ id: 'lead-a' }),
        buildCandidate({ id: 'lead-b', phoneNumber: '' }),
        buildCandidate({ id: 'lead-c', phoneNumber: '' }),
      ],
    });

    expect(plan.merges).toEqual([]);
  });

  it('breaks a creation-time tie by id so the plan is stable', () => {
    const plan = planDuplicateLeadMerges({
      maxGroupSize: 25,
      candidates: [
        buildCandidate({ id: 'lead-b' }),
        buildCandidate({ id: 'lead-a' }),
      ],
    });

    expect(plan.merges[0]?.keptLeadId).toBe('lead-a');
  });
});

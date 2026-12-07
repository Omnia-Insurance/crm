import { isNonEmptyString } from '@sniptt/guards';
import { isDefined } from 'twenty-shared/utils';

export type DuplicateLeadCandidate = {
  id: string;
  phoneNumber: string;
  // Already normalized with normalizeLeadFullName; empty for a nameless lead
  fullName: string;
  assignedAgentId: string | null;
  createdAt: Date;
};

export type DuplicateLeadMerge = {
  keptLeadId: string;
  absorbedLeadIds: string[];
};

export type DuplicateLeadMergePlan = {
  merges: DuplicateLeadMerge[];
  skippedForDifferentNames: number;
  skippedForDifferentAgents: number;
  skippedForGroupSize: number;
};

// Same rule as the create hook, applied to whole groups: every named lead on
// the number carries one name and at most one agent. The oldest lead is kept.
export const planDuplicateLeadMerges = ({
  candidates,
  maxGroupSize,
}: {
  candidates: DuplicateLeadCandidate[];
  maxGroupSize: number;
}): DuplicateLeadMergePlan => {
  const plan: DuplicateLeadMergePlan = {
    merges: [],
    skippedForDifferentNames: 0,
    skippedForDifferentAgents: 0,
    skippedForGroupSize: 0,
  };

  const candidatesByPhoneNumber = new Map<string, DuplicateLeadCandidate[]>();

  for (const candidate of candidates) {
    if (!isNonEmptyString(candidate.phoneNumber)) {
      continue;
    }

    const group = candidatesByPhoneNumber.get(candidate.phoneNumber) ?? [];

    group.push(candidate);
    candidatesByPhoneNumber.set(candidate.phoneNumber, group);
  }

  for (const group of candidatesByPhoneNumber.values()) {
    if (group.length < 2) {
      continue;
    }

    const names = new Set(
      group.map(({ fullName }) => fullName).filter(isNonEmptyString),
    );
    const agentIds = new Set(
      group.map(({ assignedAgentId }) => assignedAgentId).filter(isDefined),
    );

    if (names.size > 1) {
      plan.skippedForDifferentNames++;
      continue;
    }

    if (agentIds.size > 1) {
      plan.skippedForDifferentAgents++;
      continue;
    }

    if (group.length > maxGroupSize) {
      plan.skippedForGroupSize++;
      continue;
    }

    const [keptLead, ...absorbedLeads] = [...group].sort(
      (leadA, leadB) =>
        leadA.createdAt.getTime() - leadB.createdAt.getTime() ||
        leadA.id.localeCompare(leadB.id),
    );

    plan.merges.push({
      keptLeadId: keptLead.id,
      absorbedLeadIds: absorbedLeads.map(({ id }) => id),
    });
  }

  return plan;
};

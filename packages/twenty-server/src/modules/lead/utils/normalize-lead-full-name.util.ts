type LeadName = { firstName?: string | null; lastName?: string | null };

const normalizeNamePart = (namePart: string | null | undefined) =>
  (namePart ?? '').trim().toLowerCase();

export const normalizeLeadFullName = (name: LeadName | null | undefined) =>
  `${normalizeNamePart(name?.firstName)} ${normalizeNamePart(name?.lastName)}`.trim();

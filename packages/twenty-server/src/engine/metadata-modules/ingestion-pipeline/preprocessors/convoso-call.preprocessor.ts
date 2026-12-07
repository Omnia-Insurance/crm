import { Injectable, Logger } from '@nestjs/common';

import { isDefined } from 'twenty-shared/utils';

import { IngestionPipelineEntity } from 'src/engine/metadata-modules/ingestion-pipeline/entities/ingestion-pipeline.entity';
import { getIngestionErrorLogLabel } from 'src/engine/metadata-modules/ingestion-pipeline/utils/get-ingestion-error-log-label.util';
import { type WorkspaceRepository } from 'src/engine/twenty-orm/repository/workspace-repository';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';

type ConvosoCallPayload = Record<string, unknown> & {
  // Pull API fields
  id?: string;
  queue?: string;
  campaign?: string;
  term_reason?: string;
  // Push (webhook) fields
  uniqueid?: string;
  queue_name?: string;
  source_name?: string;
  campaign_name?: string;
  // Common fields
  lead_id?: string;
  phone_number?: string;
  phone_code?: string;
  call_date?: string;
  call_length?: string;
  status?: string;
  status_name?: string;
  call_type?: string;
  user_id?: string;
  list_id?: string;
};

type ConvosoLeadRecord = Record<string, unknown> & {
  id?: string | number;
  lead_id?: string | number;
  list_id?: string | number;
  phone_number?: string;
  alt_phone_1?: string;
  alt_phone_2?: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  address?: string;
  address1?: string;
  address2?: string;
  city?: string;
  state?: string;
  province?: string;
  postal_code?: string;
  zipcode?: string;
  country?: string;
};

type CachedConvosoLeadLookup = {
  fetchedAt: number;
  lead: ConvosoLeadRecord | null;
};

const SYSTEM_USER_IDS = new Set(['666666', '666667', '666671']);
const JUNK_EMAILS = new Set([
  'none@none.com',
  'test@test.com',
  'n/a@n/a.com',
  'na@na.com',
  'noemail@noemail.com',
  'no@email.com',
  'none@gmail.com',
  'none@email.com',
  'fake@fakemail.com',
  'none@noemail.com',
]);

const LIST_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const DEFAULT_CONVOSO_CALL_TIMEZONE = 'America/Los_Angeles';
const CONVOSO_API_BASE_URL = 'https://api.convoso.com/v1';
const CONVOSO_API_USER_AGENT = 'Omnia CRM Ingestion/1.0';

@Injectable()
export class ConvosoCallPreprocessor {
  private readonly logger = new Logger(ConvosoCallPreprocessor.name);
  private listMap: Record<string, string> | null = null;
  private listMapFetchedAt = 0;
  private readonly leadLookupCache = new Map<string, CachedConvosoLeadLookup>();

  // Repositories skip permission checks: ingestion is system work, and the
  // jobs run preprocessors in a system auth context
  constructor(private readonly workspaceOrmManager: WorkspaceOrmManager) {}

  async preProcess(
    payload: ConvosoCallPayload,
    pipeline: IngestionPipelineEntity,
    _workspaceId: string,
  ): Promise<Record<string, unknown> | null> {
    // Filter incomplete payloads — Convoso fires early with minimal data
    // Pull API uses `id`, push webhook uses `uniqueid`
    const callId = payload.id || payload.uniqueid;

    if (!payload.call_type && !payload.status && !callId) {
      this.logger.log(
        `Skipping incomplete call payload (no call_type, status, or id)`,
      );

      return null;
    }

    // Filter in-progress calls (pull API only) — no term_reason means call hasn't ended.
    // But if the call has a status (e.g. XDROP, WAITTO), it's completed even without
    // a term_reason (e.g. "Call Abandoned In Queue" never connected to an agent).
    const termReason = payload.term_reason?.toString();
    const hasStatus = !!payload.status;

    if (
      termReason !== undefined &&
      (!termReason || termReason === 'NONE') &&
      !hasStatus
    ) {
      this.logger.log(`Skipping in-progress call (term_reason: ${termReason})`);

      return null;
    }

    // Filter system users (outbound only — inbound calls abandoned in queue
    // are assigned to system users like "System DID User" by Convoso)
    const callType = (payload.call_type || '').toUpperCase();
    const userId = payload.user_id?.toString();

    if (userId && SYSTEM_USER_IDS.has(userId) && !callType.includes('IN')) {
      this.logger.log(`Skipping system user call (user_id: ${userId})`);

      return null;
    }

    // Assign calls to the System agent profile when no human agent handled them:
    // - Calls from known Convoso system user IDs (e.g. "System DID User")
    // - Calls with an "After Hours" status (queue was closed, no agent available)
    const isInboundCall = callType.includes('IN');
    const statusName = (payload.status_name || '').toLowerCase();
    const isSystemUser = userId ? SYSTEM_USER_IDS.has(userId) : false;
    const isAfterHours = statusName.includes('after hours');
    const isSystemHandledInbound =
      isInboundCall && (isSystemUser || isAfterHours);

    if (isSystemHandledInbound) {
      payload.user_id = '666666';
    }

    // Derive direction from call_type
    const direction = isInboundCall ? 'INBOUND' : 'OUTBOUND';
    const directionLabel = direction === 'INBOUND' ? 'Inbound' : 'Outbound';

    // Resolve source_name: prefer payload value, fall back to list_id lookup
    // Pull API has no source_name; always resolve via list_id
    let sourceName = payload.source_name || null;

    if (!sourceName && payload.list_id) {
      sourceName = await this.resolveConvosoListName(payload.list_id);
    }

    // Compute call name — pull API uses `queue`/`campaign`, push uses `queue_name`/`campaign_name`
    const queueName = payload.queue_name || payload.queue || null;
    const campaignName = payload.campaign_name || payload.campaign || null;
    const label = queueName || sourceName || campaignName || 'Unknown';
    const name = `${directionLabel} - ${label}`;

    // Find or create lead source
    const leadSourceId = await this.findOrCreateLeadSource(
      sourceName,
      payload.list_id,
    );

    // Resolve person by phone, create if not found
    const personId = await this.findOrCreatePersonForCall(
      payload,
      leadSourceId,
    );

    // Compute billing by matching queue/source name against Lead Source names
    // (same logic as old Cloudflare Worker: bill based on which queue handled the call)
    const duration = payload.call_length
      ? parseInt(payload.call_length.toString(), 10) || 0
      : 0;
    const billingLabel = queueName || sourceName || null;
    const billing = await this.computeBillingByQueueName(
      billingLabel,
      direction,
      duration,
      isSystemHandledInbound,
    );

    const callDateTimeZone = this.resolveConvosoCallTimeZone(pipeline);
    const callDateISO = this.convertConvosoDateToISO(
      payload.call_date,
      callDateTimeZone,
    );

    return {
      ...payload,
      _callDate: callDateISO,
      _direction: direction,
      _name: name,
      _personId: personId,
      _leadSourceId: leadSourceId,
      _billable: billing.billable,
      _costAmountMicros: billing.costAmountMicros,
      _costCurrencyCode: billing.costCurrencyCode,
    };
  }

  private async findOrCreatePersonForCall(
    payload: ConvosoCallPayload,
    leadSourceId: string | null,
  ): Promise<string | null> {
    const normalizedPhone = this.normalizePhone(payload.phone_number);

    if (!normalizedPhone) {
      return null;
    }

    const personRepo =
      this.workspaceOrmManager.getRepositoryWithoutPermissionChecks('person');

    const wherePhoneMatches = {
      phones: {
        primaryPhoneNumber: normalizedPhone,
      },
    };
    // Oldest first, so every call from a shared number lands on the same lead
    const oldestFirst = { createdAt: 'ASC', id: 'ASC' } as const;

    const existing = await personRepo.findOne({
      where: wherePhoneMatches,
      order: oldestFirst,
    });

    if (existing) {
      const existingRecord: Record<string, unknown> = existing;
      const existingId = existing.id;

      const directUpdates = this.buildLeadSourceUpdate(
        existingRecord,
        leadSourceId,
      );

      if (!this.shouldFetchLeadDetailsForPerson(existingRecord)) {
        await this.applyPersonUpdates(
          personRepo,
          existingId,
          directUpdates,
          `Updated Person ${existingId} from call metadata`,
        );

        this.logger.log(`Matched Person ${existingId} by phone`);

        return existingId;
      }

      const leadDetails = await this.resolveConvosoLeadDetails(
        payload,
        normalizedPhone,
      );
      const enrichmentUpdates = this.buildPersonEnrichmentUpdates(
        existingRecord,
        leadDetails,
        leadSourceId,
      );

      await this.applyPersonUpdates(
        personRepo,
        existingId,
        enrichmentUpdates,
        `Enriched Person ${existingId} from Convoso lead data`,
      );

      this.logger.log(`Matched Person ${existingId} by phone`);

      return existingId;
    }

    const leadDetails = await this.resolveConvosoLeadDetails(
      payload,
      normalizedPhone,
    );

    // Create person from call data if not found
    try {
      const personData = this.buildPersonData(
        normalizedPhone,
        leadDetails,
        leadSourceId,
      );

      const [created] = await personRepo.save(personData);

      // Without an id the call would silently lose its lead link
      if (!isDefined(created)) {
        throw new Error('Person save returned no record');
      }

      // Two calls from one new number can be ingested at the same moment and
      // both miss the lookup above. The older lead wins and this one is undone.
      const oldest = await personRepo.findOne({
        where: wherePhoneMatches,
        order: oldestFirst,
      });

      if (isDefined(oldest) && oldest.id !== created.id) {
        await personRepo.delete(created.id);

        this.logger.log(
          `Dropped Person ${created.id}: ${oldest.id} was created first for the same phone`,
        );

        return oldest.id;
      }

      this.logger.log(`Created Person ${created.id} from call phone`);

      return created.id;
    } catch (error) {
      this.logger.error(
        `Failed to create Person for call: ${getIngestionErrorLogLabel(error)}`,
      );

      return null;
    }
  }

  private async resolveConvosoLeadDetails(
    payload: ConvosoCallPayload,
    normalizedPhone: string | null,
  ): Promise<ConvosoLeadRecord | null> {
    const leadId = this.cleanText(payload.lead_id);

    if (leadId) {
      const byLeadId = await this.getCachedConvosoLead(`lead:${leadId}`, () =>
        this.fetchConvosoLeadByLeadId(leadId),
      );

      if (byLeadId) {
        return byLeadId;
      }
    }

    if (!normalizedPhone) {
      return null;
    }

    const listId = this.cleanText(payload.list_id);

    return await this.getCachedConvosoLead(
      `phone:${normalizedPhone}:list:${listId ?? ''}`,
      () => this.fetchConvosoLeadByPhone(normalizedPhone, listId),
    );
  }

  private async getCachedConvosoLead(
    cacheKey: string,
    loader: () => Promise<ConvosoLeadRecord | null>,
  ): Promise<ConvosoLeadRecord | null> {
    const cached = this.leadLookupCache.get(cacheKey);
    const now = Date.now();

    if (cached && now - cached.fetchedAt <= LIST_CACHE_TTL_MS) {
      return cached.lead;
    }

    const lead = await loader();

    this.leadLookupCache.set(cacheKey, {
      fetchedAt: now,
      lead,
    });

    return lead;
  }

  private async fetchConvosoLeadByLeadId(
    leadId: string,
  ): Promise<ConvosoLeadRecord | null> {
    const leads = await this.searchConvosoLeads({ lead_id: leadId });

    if (!leads.length) {
      return null;
    }

    const exactMatches = leads.filter((lead) =>
      this.matchesLeadId(lead, leadId),
    );

    if (exactMatches.length > 0) {
      return exactMatches[0];
    }

    return leads.length === 1 ? leads[0] : null;
  }

  private async fetchConvosoLeadByPhone(
    normalizedPhone: string,
    listId: string | null,
  ): Promise<ConvosoLeadRecord | null> {
    if (listId) {
      const scopedLead = this.pickLeadFromPhoneMatches(
        await this.searchConvosoLeads({
          phone_number: normalizedPhone,
          list_id: listId,
        }),
        normalizedPhone,
        listId,
      );

      if (scopedLead) {
        return scopedLead;
      }
    }

    return this.pickLeadFromPhoneMatches(
      await this.searchConvosoLeads({ phone_number: normalizedPhone }),
      normalizedPhone,
      null,
    );
  }

  private async searchConvosoLeads(
    params: Record<string, string | null | undefined>,
  ): Promise<ConvosoLeadRecord[]> {
    const apiToken = process.env.CONVOSO_API_TOKEN;

    if (!apiToken) {
      this.logger.warn(
        'CONVOSO_API_TOKEN not set, cannot resolve lead details for call ingestion',
      );

      return [];
    }

    try {
      const searchParams = new URLSearchParams({
        auth_token: apiToken,
        offset: '0',
        limit: '10',
      });

      for (const [key, value] of Object.entries(params)) {
        if (value) {
          searchParams.set(key, value);
        }
      }

      const response = await fetch(
        `${CONVOSO_API_BASE_URL}/leads/search?${searchParams.toString()}`,
        {
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'User-Agent': CONVOSO_API_USER_AGENT,
          },
        },
      );

      if (!response.ok) {
        this.logger.error(`Convoso Leads API returned ${response.status}`);

        return [];
      }

      return this.extractConvosoLeadCandidates(await response.json());
    } catch (error) {
      this.logger.error(
        `Failed to fetch Convoso leads: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );

      return [];
    }
  }

  private extractConvosoLeadCandidates(json: unknown): ConvosoLeadRecord[] {
    if (Array.isArray(json)) {
      return json.filter((value): value is ConvosoLeadRecord =>
        this.looksLikeConvosoLeadRecord(value),
      );
    }

    if (!json || typeof json !== 'object') {
      return [];
    }

    const root = json as Record<string, unknown>;
    const nestedData =
      root.data && typeof root.data === 'object'
        ? (root.data as Record<string, unknown>)
        : null;

    if (this.looksLikeConvosoLeadRecord(root)) {
      return [root as ConvosoLeadRecord];
    }

    if (nestedData && this.looksLikeConvosoLeadRecord(nestedData)) {
      return [nestedData as ConvosoLeadRecord];
    }

    const candidateCollections = [
      root.data,
      root.results,
      root.leads,
      root.entries,
      ...(nestedData
        ? [
            nestedData.data,
            nestedData.results,
            nestedData.leads,
            // Convoso /leads/search wraps results in {data: {entries: [...]}}.
            // Without this, every lookup silently returns [] and we lose all
            // name/email enrichment.
            nestedData.entries,
          ]
        : []),
    ];

    for (const collection of candidateCollections) {
      if (!Array.isArray(collection)) {
        continue;
      }

      const leads = collection.filter((value): value is ConvosoLeadRecord =>
        this.looksLikeConvosoLeadRecord(value),
      );

      if (leads.length > 0) {
        return leads;
      }
    }

    return [];
  }

  private looksLikeConvosoLeadRecord(
    value: unknown,
  ): value is ConvosoLeadRecord {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return false;
    }

    const record = value as Record<string, unknown>;

    return (
      record.lead_id !== undefined ||
      record.id !== undefined ||
      record.phone_number !== undefined ||
      record.first_name !== undefined ||
      record.last_name !== undefined ||
      record.email !== undefined
    );
  }

  private pickLeadFromPhoneMatches(
    leads: ConvosoLeadRecord[],
    normalizedPhone: string,
    listId: string | null,
  ): ConvosoLeadRecord | null {
    if (!leads.length) {
      return null;
    }

    const phoneMatches = leads.filter((lead) =>
      this.matchesLeadPhone(lead, normalizedPhone),
    );
    const candidates = phoneMatches.length > 0 ? phoneMatches : leads;
    const listScopedCandidates =
      listId === null
        ? candidates
        : candidates.filter((lead) => this.matchesListId(lead, listId));
    const selectedCandidates =
      listScopedCandidates.length > 0 ? listScopedCandidates : candidates;

    if (selectedCandidates.length === 1) {
      return selectedCandidates[0];
    }

    const uniqueLeadIds = new Set(
      selectedCandidates
        .map((lead) => this.getLeadIdentifier(lead))
        .filter((value): value is string => !!value),
    );

    if (selectedCandidates.length > 0 && uniqueLeadIds.size <= 1) {
      return selectedCandidates[0];
    }

    if (selectedCandidates.length > 1) {
      this.logger.warn(
        `Convoso phone lookup returned ${selectedCandidates.length} leads, skipping enrichment`,
      );
    }

    return null;
  }

  private matchesLeadId(lead: ConvosoLeadRecord, leadId: string): boolean {
    const candidateId = this.getLeadIdentifier(lead);

    return candidateId === leadId;
  }

  private matchesLeadPhone(
    lead: ConvosoLeadRecord,
    normalizedPhone: string,
  ): boolean {
    return [lead.phone_number, lead.alt_phone_1, lead.alt_phone_2].some(
      (phone) =>
        this.normalizePhone(this.cleanText(phone) ?? undefined) ===
        normalizedPhone,
    );
  }

  private matchesListId(lead: ConvosoLeadRecord, listId: string): boolean {
    return this.cleanText(lead.list_id) === listId;
  }

  private getLeadIdentifier(lead: ConvosoLeadRecord): string | null {
    return this.cleanText(lead.lead_id) ?? this.cleanText(lead.id);
  }

  private shouldFetchLeadDetailsForPerson(
    person: Record<string, unknown>,
  ): boolean {
    return !this.hasPersonName(person) || !this.hasPrimaryEmail(person);
  }

  private hasPersonName(person: Record<string, unknown>): boolean {
    const name = person.name as Record<string, unknown> | undefined;

    return (
      this.hasNonEmptyString(name?.firstName) ||
      this.hasNonEmptyString(name?.lastName)
    );
  }

  private hasPrimaryEmail(person: Record<string, unknown>): boolean {
    const emails = person.emails as Record<string, unknown> | undefined;

    return this.isValidEmail(this.cleanText(emails?.primaryEmail) ?? '');
  }

  private buildLeadSourceUpdate(
    person: Record<string, unknown>,
    leadSourceId: string | null,
  ): Record<string, unknown> {
    const updates: Record<string, unknown> = {};

    if (leadSourceId && !person.leadSourceId) {
      updates.leadSourceId = leadSourceId;
    }

    return updates;
  }

  private buildPersonData(
    normalizedPhone: string,
    leadDetails: ConvosoLeadRecord | null,
    leadSourceId: string | null,
  ): Record<string, unknown> {
    const personData: Record<string, unknown> = {
      phones: {
        primaryPhoneNumber: normalizedPhone,
        primaryPhoneCallingCode: '+1',
        primaryPhoneCountryCode: 'US',
      },
      name: this.buildPersonName(leadDetails),
    };

    const email = this.extractPrimaryEmail(leadDetails);

    if (email) {
      personData.emails = { primaryEmail: email };
    }

    const address = this.buildPersonAddress(leadDetails);

    if (address) {
      personData.addressCustom = address;
    }

    if (leadSourceId) {
      personData.leadSourceId = leadSourceId;
    }

    return personData;
  }

  private buildPersonEnrichmentUpdates(
    person: Record<string, unknown>,
    leadDetails: ConvosoLeadRecord | null,
    leadSourceId: string | null,
  ): Record<string, unknown> {
    const updates = this.buildLeadSourceUpdate(person, leadSourceId);
    const currentName =
      (person.name as Record<string, unknown> | undefined) ?? {};
    const incomingName = this.buildPersonName(leadDetails);
    const nextFirstName =
      this.cleanText(currentName.firstName) ?? incomingName.firstName;
    const nextLastName =
      this.cleanText(currentName.lastName) ?? incomingName.lastName;

    if (
      nextFirstName !== (this.cleanText(currentName.firstName) ?? '') ||
      nextLastName !== (this.cleanText(currentName.lastName) ?? '')
    ) {
      updates.name = {
        ...currentName,
        firstName: nextFirstName,
        lastName: nextLastName,
      };
    }

    const currentEmails =
      (person.emails as Record<string, unknown> | undefined) ?? {};
    const incomingEmail = this.extractPrimaryEmail(leadDetails);

    if (
      incomingEmail &&
      !this.isValidEmail(this.cleanText(currentEmails.primaryEmail) ?? '')
    ) {
      updates.emails = {
        ...currentEmails,
        primaryEmail: incomingEmail,
      };
    }

    const mergedAddress = this.mergePersonAddress(
      person.addressCustom as Record<string, unknown> | undefined,
      this.buildPersonAddress(leadDetails),
    );

    if (mergedAddress) {
      updates.addressCustom = mergedAddress;
    }

    return updates;
  }

  private buildPersonName(leadDetails: ConvosoLeadRecord | null): {
    firstName: string;
    lastName: string;
  } {
    return {
      firstName: this.formatNamePart(leadDetails?.first_name),
      lastName: this.formatNamePart(leadDetails?.last_name),
    };
  }

  private buildPersonAddress(
    leadDetails: ConvosoLeadRecord | null,
  ): Record<string, string> | null {
    if (!leadDetails) {
      return null;
    }

    const addressStreet1 =
      this.cleanText(leadDetails.address1) ??
      this.cleanText(leadDetails.address);
    const addressStreet2 = this.cleanText(leadDetails.address2);
    const addressCity = this.cleanText(leadDetails.city);
    const addressState =
      this.cleanText(leadDetails.state) ?? this.cleanText(leadDetails.province);
    const addressPostcode =
      this.cleanText(leadDetails.postal_code) ??
      this.cleanText(leadDetails.zipcode);
    const addressCountry = this.cleanText(leadDetails.country);

    if (
      !addressStreet1 &&
      !addressStreet2 &&
      !addressCity &&
      !addressState &&
      !addressPostcode &&
      !addressCountry
    ) {
      return null;
    }

    const address: Record<string, string> = {};

    if (addressStreet1) {
      address.addressStreet1 = addressStreet1;
    }
    if (addressStreet2) {
      address.addressStreet2 = addressStreet2;
    }
    if (addressCity) {
      address.addressCity = addressCity;
    }
    if (addressState) {
      address.addressState = addressState;
    }
    if (addressPostcode) {
      address.addressPostcode = addressPostcode;
    }
    if (addressCountry) {
      address.addressCountry = addressCountry;
    }

    return address;
  }

  private mergePersonAddress(
    currentAddress: Record<string, unknown> | undefined,
    incomingAddress: Record<string, string> | null,
  ): Record<string, unknown> | null {
    if (!incomingAddress) {
      return null;
    }

    const mergedAddress = { ...(currentAddress ?? {}) };
    let hasChanges = false;

    for (const [key, value] of Object.entries(incomingAddress)) {
      if (!this.hasNonEmptyString(mergedAddress[key]) && value) {
        mergedAddress[key] = value;
        hasChanges = true;
      }
    }

    return hasChanges ? mergedAddress : null;
  }

  private extractPrimaryEmail(
    leadDetails: ConvosoLeadRecord | null,
  ): string | null {
    const email = this.cleanText(leadDetails?.email)?.toLowerCase() ?? '';

    return this.isValidEmail(email) ? email : null;
  }

  private async applyPersonUpdates(
    personRepo: WorkspaceRepository,
    personId: string,
    updates: Record<string, unknown>,
    successMessage: string,
  ): Promise<void> {
    if (Object.keys(updates).length === 0) {
      return;
    }

    try {
      await personRepo.update(personId, updates);
      this.logger.log(successMessage);
    } catch (error) {
      this.logger.warn(
        `Failed to update Person ${personId}: ${getIngestionErrorLogLabel(error)}`,
      );
    }
  }

  private async findOrCreateLeadSource(
    sourceName: string | null,
    listId: string | undefined,
  ): Promise<string | null> {
    if (!sourceName) {
      return null;
    }

    const leadSourceRepo =
      this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
        'leadSource',
      );

    const existing = await leadSourceRepo.findOne({
      where: { name: sourceName },
    });

    if (existing) {
      return existing.id;
    }

    try {
      const data: Record<string, unknown> = { name: sourceName };

      if (listId) {
        data.convosoListId = listId;
      }

      const [created] = await leadSourceRepo.save(data);

      if (!isDefined(created)) {
        throw new Error('Lead Source save returned no record');
      }

      this.logger.log(`Created new Lead Source: "${sourceName}"`);

      return created.id;
    } catch (error) {
      this.logger.error(
        `Failed to create Lead Source "${sourceName}": ${error instanceof Error ? error.message : 'Unknown error'}`,
      );

      return null;
    }
  }

  // Compute billing by matching queue/source name against Lead Source names.
  // Mirrors old Cloudflare Worker logic: the queue name determines the cost,
  // not the person's assigned lead source. Only inbound calls are billable.
  private async computeBillingByQueueName(
    billingLabel: string | null,
    direction: string,
    duration: number,
    isSystemHandledInbound: boolean,
  ): Promise<{
    billable: boolean;
    costAmountMicros: number;
    costCurrencyCode: string;
  }> {
    const noBill = {
      billable: false,
      costAmountMicros: 0,
      costCurrencyCode: 'USD',
    };

    // OMNIA-CUSTOM: inbound calls assigned to the System agent never reached
    // a human agent and must never be billed.
    if (isSystemHandledInbound) {
      return noBill;
    }

    if (direction !== 'INBOUND' || !billingLabel) {
      return noBill;
    }

    const leadSourceRepo =
      this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
        'leadSource',
      );

    // Fetch all lead sources and find one whose name matches the queue/source label
    const allSources: Record<string, unknown>[] = await leadSourceRepo.find();

    const labelLower = billingLabel.toLowerCase();
    const labelWords = labelLower.split(/\s+/);
    let matchedSource: Record<string, unknown> | null = null;
    let bestMatchWords = 0;

    for (const source of allSources) {
      const sourceName = ((source.name as string) || '').toLowerCase();

      if (!sourceName) {
        continue;
      }

      // Exact match — highest priority
      if (sourceName === labelLower) {
        matchedSource = source;
        break;
      }

      // Substring match (full name contained in the other)
      // Prefer longest matching name (most specific), matching old CRM behavior
      if (labelLower.includes(sourceName) || sourceName.includes(labelLower)) {
        if (
          !matchedSource ||
          bestMatchWords < 999 ||
          sourceName.length >
            ((matchedSource.name as string) || '').toLowerCase().length
        ) {
          matchedSource = source;
          bestMatchWords = 999;
        }

        continue;
      }

      // Word-prefix match: count how many leading words are identical
      // e.g. "Slate U65 Live Transfers" matches "Slate U65 Leads" (2 words: "slate", "u65")
      const sourceWords = sourceName.split(/\s+/);
      let matchingWords = 0;

      for (
        let i = 0;
        i < Math.min(labelWords.length, sourceWords.length);
        i++
      ) {
        if (labelWords[i] === sourceWords[i]) {
          matchingWords++;
        } else {
          break;
        }
      }

      // Require at least 2 matching leading words to avoid false positives
      if (matchingWords >= 2 && matchingWords > bestMatchWords) {
        matchedSource = source;
        bestMatchWords = matchingWords;
      }
    }

    if (!matchedSource) {
      return noBill;
    }

    const costPerCall = matchedSource.costPerCall as
      | { amountMicros?: number }
      | undefined;
    const costMicros = costPerCall?.amountMicros ?? 0;
    const minDuration = (matchedSource.minimumCallDuration as number) ?? 0;

    if (costMicros === 0) {
      return noBill;
    }

    const meetsDuration = minDuration === 0 || duration >= minDuration;

    return {
      billable: meetsDuration,
      costAmountMicros: meetsDuration ? costMicros : 0,
      costCurrencyCode: 'USD',
    };
  }

  private async resolveConvosoListName(listId: string): Promise<string | null> {
    const now = Date.now();

    // Refresh cache if stale or not yet loaded
    if (!this.listMap || now - this.listMapFetchedAt > LIST_CACHE_TTL_MS) {
      const apiToken = process.env.CONVOSO_API_TOKEN;

      if (!apiToken) {
        this.logger.warn(
          'CONVOSO_API_TOKEN not set, cannot resolve list_id to name',
        );

        return null;
      }

      try {
        const response = await fetch(
          `${CONVOSO_API_BASE_URL}/lists/search?auth_token=${apiToken}`,
          {
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              'User-Agent': CONVOSO_API_USER_AGENT,
            },
          },
        );

        if (!response.ok) {
          this.logger.error(`Convoso Lists API returned ${response.status}`);

          return null;
        }

        const json = (await response.json()) as {
          success: boolean;
          data?: Array<{ id: number; name: string }>;
        };

        if (!json.success || !json.data?.length) {
          return null;
        }

        this.listMap = {};

        for (const list of json.data) {
          this.listMap[String(list.id)] = list.name;
        }

        this.listMapFetchedAt = now;
        this.logger.log(`Cached ${json.data.length} Convoso lists`);
      } catch (error) {
        this.logger.error(
          `Failed to fetch Convoso lists: ${error instanceof Error ? error.message : 'Unknown error'}`,
        );

        return null;
      }
    }

    return this.listMap?.[listId] ?? null;
  }

  private resolveConvosoCallTimeZone(
    pipeline: IngestionPipelineEntity,
  ): string {
    const configuredTimeZone =
      pipeline.sourceRequestConfig?.dateRangeParams?.timezone;

    if (!configuredTimeZone) {
      return DEFAULT_CONVOSO_CALL_TIMEZONE;
    }

    try {
      new Intl.DateTimeFormat('en-US', {
        timeZone: configuredTimeZone,
      }).format(new Date());

      return configuredTimeZone;
    } catch {
      this.logger.warn(
        `Invalid Convoso call timezone "${configuredTimeZone}", falling back to ${DEFAULT_CONVOSO_CALL_TIMEZONE}`,
      );

      return DEFAULT_CONVOSO_CALL_TIMEZONE;
    }
  }

  // Convoso API returns naive local timestamps. Use the pipeline's configured
  // source timezone so the stored UTC instant matches the source account.
  private convertConvosoDateToISO(
    dateStr: string | undefined,
    timeZone: string,
  ): string | null {
    if (!dateStr) {
      return null;
    }

    const match = dateStr.match(
      /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/,
    );

    if (!match) {
      // Already ISO or unknown format — parse as-is
      const d = new Date(dateStr);

      return isNaN(d.getTime()) ? null : d.toISOString();
    }

    const [, yearStr, monthStr, dayStr, hourStr, minuteStr, secondStr] = match;
    const localIso =
      `${yearStr}-${monthStr}-${dayStr}T` +
      `${hourStr}:${minuteStr}:${secondStr}`;
    const offsetMinutes = this.getTimeZoneOffsetMinutes(localIso, timeZone);

    if (offsetMinutes === null) {
      return null;
    }

    const utcDate = new Date(`${localIso}Z`);

    utcDate.setUTCMinutes(utcDate.getUTCMinutes() - offsetMinutes);

    return utcDate.toISOString();
  }

  private getTimeZoneOffsetMinutes(
    localIso: string,
    timeZone: string,
  ): number | null {
    try {
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone,
        timeZoneName: 'shortOffset',
      });
      const parts = formatter.formatToParts(new Date(`${localIso}Z`));
      const offsetPart = parts.find(
        (part) => part.type === 'timeZoneName',
      )?.value;

      if (!offsetPart) {
        return null;
      }

      if (offsetPart === 'GMT') {
        return 0;
      }

      const match = offsetPart.match(/^GMT([+-])(\d{1,2})(?::?(\d{2}))?$/);

      if (!match) {
        return null;
      }

      const [, sign, hoursStr, minutesStr] = match;
      const hours = parseInt(hoursStr, 10);
      const minutes = parseInt(minutesStr ?? '0', 10);
      const totalMinutes = hours * 60 + minutes;

      return sign === '-' ? -totalMinutes : totalMinutes;
    } catch {
      return null;
    }
  }

  private normalizePhone(phone: string | undefined): string | null {
    if (!phone) {
      return null;
    }

    const digits = phone.toString().replace(/\D/g, '');

    // Handle 11-digit numbers starting with 1 (US country code)
    if (digits.length === 11 && digits.startsWith('1')) {
      return digits.slice(1);
    }

    return digits.length === 10 ? digits : null;
  }

  private cleanText(value: unknown): string | null {
    if (value === null || value === undefined) {
      return null;
    }

    const trimmed = value.toString().trim();

    if (!trimmed) {
      return null;
    }

    const lowered = trimmed.toLowerCase();

    if (lowered === 'null' || lowered === 'undefined' || lowered === 'n/a') {
      return null;
    }

    return trimmed;
  }

  private hasNonEmptyString(value: unknown): boolean {
    return !!this.cleanText(value);
  }

  private formatNamePart(value: unknown): string {
    const cleaned = this.cleanText(value);

    if (!cleaned) {
      return '';
    }

    return cleaned
      .toLowerCase()
      .replace(/(^|[\s'-])[a-z]/g, (match) => match.toUpperCase());
  }

  private isValidEmail(email: string): boolean {
    if (!email) {
      return false;
    }

    const normalizedEmail = email.trim().toLowerCase();

    return (
      normalizedEmail.includes('@') &&
      normalizedEmail.includes('.') &&
      !JUNK_EMAILS.has(normalizedEmail)
    );
  }
}

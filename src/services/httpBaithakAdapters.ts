import { Guest, RepairProposal, SeatingVersion, SolverRunSummary, WeddingProject } from '../types/baithak';
import {
  BaithakApiError,
  BaithakBackendConfig,
  BaithakRepairApi,
  BaithakSolverApi,
  BaithakVersionApi,
  computeRepairDiff,
  evaluateSeatingPlan,
  reconstructGuestsFromVersion,
  RepairPlanRequest,
  RestoreVersionRequest,
  RestoreVersionResponse,
  SaveVersionRequest,
  SolveSeatingRequest,
  SolveSeatingResponse,
} from './baithakContracts';

const HTTP_TIMEOUT_MS = 15000;

async function postJson<TResponse>(
  url: string,
  body: unknown,
  headers?: Record<string, string>
): Promise<TResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new BaithakApiError('BAITHAK API request timed out.', 'NETWORK_ERROR');
    }
    throw new BaithakApiError(
      err instanceof Error ? err.message : 'Network error communicating with BAITHAK API.',
      'NETWORK_ERROR'
    );
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new BaithakApiError(
      text || `BAITHAK API returned status ${res.status}`,
      'HTTP_ERROR',
      res.status
    );
  }

  try {
    return (await res.json()) as TResponse;
  } catch {
    throw new BaithakApiError('Invalid JSON payload received from BAITHAK API.', 'INVALID_RESPONSE');
  }
}

async function getJson<TResponse>(
  url: string,
  headers?: Record<string, string>
): Promise<TResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...headers,
      },
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new BaithakApiError('BAITHAK API request timed out.', 'NETWORK_ERROR');
    }
    throw new BaithakApiError(
      err instanceof Error ? err.message : 'Network error communicating with BAITHAK API.',
      'NETWORK_ERROR'
    );
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new BaithakApiError(
      text || `BAITHAK API returned status ${res.status}`,
      'HTTP_ERROR',
      res.status
    );
  }

  try {
    return (await res.json()) as TResponse;
  } catch {
    throw new BaithakApiError('Invalid JSON payload received from BAITHAK API.', 'INVALID_RESPONSE');
  }
}

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/**
 * Production HTTP Adapter for the Seating Solver API.
 * Expects either `{ updatedGuests, summary }` or `{ assignments: Record<guestId, tableId|null>, summary? }`.
 */
export class HttpSeatingSolverAdapter implements BaithakSolverApi {
  readonly kind = 'backend-api' as const;
  private readonly baseUrl: string;
  private readonly solvePath: string;
  private readonly headers?: Record<string, string>;

  constructor(config: Required<Pick<BaithakBackendConfig, 'baseUrl'>> & BaithakBackendConfig) {
    this.baseUrl = config.baseUrl;
    this.solvePath = config.endpoints?.solvePath ?? '/seating/solve';
    this.headers = config.headers;
  }

  async solveSeating(request: SolveSeatingRequest): Promise<SolveSeatingResponse> {
    const data = await postJson<{
      updatedGuests?: Guest[];
      assignments?: Record<string, { tableId: string | null; reason?: string }>;
      summary?: SolverRunSummary;
    }>(
      joinUrl(this.baseUrl, this.solvePath),
      {
        weddingId: request.wedding.id,
        mode: request.mode,
        venue: request.wedding.venue,
        guests: request.wedding.guests,
        rules: request.wedding.rules,
      },
      this.headers
    );

    const updatedGuests: Guest[] = data.updatedGuests
      ? data.updatedGuests
      : data.assignments
      ? request.wedding.guests.map((g) => {
          const entry = data.assignments?.[g.id];
          if (!entry) return g;
          return {
            ...g,
            assignedTableId: entry.tableId,
            assignmentReason: entry.reason ?? g.assignmentReason,
          };
        })
      : [];

    if (updatedGuests.length === 0 && request.wedding.guests.length > 0) {
      throw new BaithakApiError(
        'Solver response did not include updated guest assignments.',
        'INVALID_RESPONSE'
      );
    }

    const evalResult = evaluateSeatingPlan({ ...request.wedding, guests: updatedGuests });
    const assignedCount = evalResult.activeGuests.filter((g) => Boolean(g.assignedTableId)).length;

    const summary: SolverRunSummary = data.summary ?? {
      ranAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      mode: request.mode,
      assignedCount,
      unassignedCount: evalResult.unassignedGuests.length,
      conflictCount: evalResult.conflicts.length,
      rulesEvaluated: evalResult.rulesEvaluated,
      rulesSatisfied: evalResult.rulesSatisfied,
      notes: 'Computed by backend BAITHAK solver service.',
    };

    return {
      updatedGuests,
      summary,
      adapterOrigin: 'backend-api',
    };
  }
}

/**
 * Production HTTP Adapter for Repair Mode Diff Proposals.
 * Can consume a full `RepairProposal` directly or compute diffs from `proposedGuests` returned by the backend.
 */
export class HttpSeatingRepairAdapter implements BaithakRepairApi {
  readonly kind = 'backend-api' as const;
  private readonly baseUrl: string;
  private readonly repairPath: string;
  private readonly headers?: Record<string, string>;

  constructor(config: Required<Pick<BaithakBackendConfig, 'baseUrl'>> & BaithakBackendConfig) {
    this.baseUrl = config.baseUrl;
    this.repairPath = config.endpoints?.repairPath ?? '/seating/repair';
    this.headers = config.headers;
  }

  async generateRepairProposal(request: RepairPlanRequest): Promise<RepairProposal> {
    const data = await postJson<
      Partial<RepairProposal> & { proposedGuests?: Guest[]; notes?: string }
    >(
      joinUrl(this.baseUrl, this.repairPath),
      {
        weddingId: request.wedding.id,
        mode: request.mode,
        baselineVersionId: request.baselineVersion?.id ?? null,
        venue: request.wedding.venue,
        guests: request.wedding.guests,
        rules: request.wedding.rules,
      },
      this.headers
    );

    if (
      data.movedGuests &&
      data.addedGuests &&
      data.removedGuests &&
      data.proposedGuests
    ) {
      return {
        id: data.id ?? `rep-api-${Date.now()}`,
        generatedAt: data.generatedAt ?? new Date().toISOString(),
        mode: data.mode ?? request.mode,
        adapterOrigin: 'backend-api',
        adapterNotice:
          data.adapterNotice ?? 'Generated by configured BAITHAK Backend Repair API.',
        baselineLabel:
          data.baselineLabel ??
          (request.baselineVersion
            ? `v${request.baselineVersion.versionNumber} · ${request.baselineVersion.label}`
            : 'Current Live Plan'),
        previousGuests: data.previousGuests ?? request.wedding.guests,
        proposedGuests: data.proposedGuests,
        movedGuests: data.movedGuests,
        addedGuests: data.addedGuests,
        removedGuests: data.removedGuests,
        unchangedCount: data.unchangedCount ?? 0,
        conflictsBefore: data.conflictsBefore ?? 0,
        conflictsAfter: data.conflictsAfter ?? 0,
        unassignedBefore: data.unassignedBefore ?? 0,
        unassignedAfter: data.unassignedAfter ?? 0,
        rulesSatisfiedBefore: data.rulesSatisfiedBefore ?? 0,
        rulesSatisfiedAfter: data.rulesSatisfiedAfter ?? 0,
        rulesEvaluated: data.rulesEvaluated ?? 0,
        notes: data.notes ?? 'Backend repair proposal ready for review.',
      };
    }

    if (!data.proposedGuests) {
      throw new BaithakApiError(
        'Repair response did not include proposedGuests or structured diff.',
        'INVALID_RESPONSE'
      );
    }

    const baselineGuests = request.baselineVersion
      ? reconstructGuestsFromVersion(request.wedding, request.baselineVersion)
      : request.wedding.guests;
    const baselineLabel = request.baselineVersion
      ? `v${request.baselineVersion.versionNumber} · ${request.baselineVersion.label}`
      : 'Current Live Plan';

    return computeRepairDiff(
      request.wedding,
      baselineGuests,
      data.proposedGuests,
      request.mode,
      baselineLabel,
      'backend-api',
      'Generated by configured BAITHAK Backend Repair API.',
      data.notes ?? 'Backend repair proposal ready for review.'
    );
  }
}

/**
 * Production HTTP Adapter for Version History persistence.
 */
export class HttpVersionHistoryAdapter implements BaithakVersionApi {
  readonly kind = 'backend-api' as const;
  private readonly baseUrl: string;
  private readonly versionsPath: string;
  private readonly headers?: Record<string, string>;

  constructor(config: Required<Pick<BaithakBackendConfig, 'baseUrl'>> & BaithakBackendConfig) {
    this.baseUrl = config.baseUrl;
    this.versionsPath = config.endpoints?.versionsPath ?? '/seating/versions';
    this.headers = config.headers;
  }

  async listVersions(wedding: WeddingProject): Promise<SeatingVersion[]> {
    const path = `${this.versionsPath}?weddingId=${encodeURIComponent(wedding.id)}`;
    const data = await getJson<{ versions: SeatingVersion[] }>(
      joinUrl(this.baseUrl, path),
      this.headers
    );
    if (!Array.isArray(data.versions)) {
      throw new BaithakApiError('Invalid version list response from API.', 'INVALID_RESPONSE');
    }
    return data.versions.map((v) => ({ ...v, adapterOrigin: 'backend-api' }));
  }

  async createVersionSnapshot(request: SaveVersionRequest): Promise<SeatingVersion> {
    const data = await postJson<{ version: SeatingVersion }>(
      joinUrl(this.baseUrl, this.versionsPath),
      {
        weddingId: request.wedding.id,
        label: request.label,
        source: request.source,
        guests: request.wedding.guests,
      },
      this.headers
    );
    if (!data.version) {
      throw new BaithakApiError('Invalid version snapshot response from API.', 'INVALID_RESPONSE');
    }
    return { ...data.version, adapterOrigin: 'backend-api' };
  }

  async restoreVersion(request: RestoreVersionRequest): Promise<RestoreVersionResponse> {
    const path = `${this.versionsPath}/${encodeURIComponent(request.versionId)}/restore`;
    const data = await postJson<RestoreVersionResponse>(
      joinUrl(this.baseUrl, path),
      { weddingId: request.wedding.id },
      this.headers
    );
    if (!data.version || !Array.isArray(data.restoredGuests)) {
      throw new BaithakApiError('Invalid version restore response from API.', 'INVALID_RESPONSE');
    }
    return data;
  }
}

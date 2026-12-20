import {
  AuthSession,
  Guest,
  Household,
  RepairProposal,
  SeatingRule,
  SeatingVersion,
  Venue,
  WeddingProject,
} from '../types/baithak';
import {
  BaithakApiError,
  BaithakAuthApi,
  BaithakBackendConfig,
  BaithakErrorCode,
  BaithakEventApi,
  BaithakRepairApi,
  BaithakSolverApi,
  BaithakVersionApi,
  ConfirmRegistrationRequest,
  CreateEventPayload,
  LoginRequest,
  OrganiserProfile,
  PublicFindResult,
  PublicLookupStatus,
  RegisterRequest,
  RegisterResponse,
  RepairPlanRequest,
  RestoreVersionRequest,
  RestoreVersionResponse,
  SaveVersionRequest,
  SolveSeatingRequest,
  SolveSeatingResponse,
  ValidatePlacementPayload,
  ValidatePlacementResult,
} from './baithakContracts';
import {
  applyBackendPlanToGuests,
  BackendEvent,
  BackendGuest,
  BackendHousehold,
  BackendPlan,
  BackendRule,
  fromBackendEvent,
  fromBackendGuest,
  fromBackendHousehold,
  fromBackendPlanToSummary,
  fromBackendPlanToVersion,
  fromBackendRepairToProposal,
  fromBackendRule,
  toBackendGuestInput,
  toBackendHouseholdsPayload,
  toBackendRulePayload,
  toBackendVenue,
} from './baithakMappers';

const HTTP_TIMEOUT_MS = 15000;
const SOLVE_POLL_INTERVAL_MS = 300;
const SOLVE_POLL_MAX_ATTEMPTS = 60;

interface BackendErrorBody {
  error_code?: string;
  message?: string;
  details?: string[];
  detail?: string;
}

interface RequestOptions {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  requiresAuth?: boolean;
  overrideToken?: string;
  extraHeaders?: Record<string, string>;
}

function resolveApiBase(rawBaseUrl: string): string {
  const cleaned = rawBaseUrl.trim().replace(/\/+$/, '');
  if (!cleaned) return '';
  return cleaned.endsWith('/api/v1') ? cleaned : `${cleaned}/api/v1`;
}

function joinUrl(apiBase: string, path: string): string {
  return `${apiBase}/${path.replace(/^\/+/, '')}`;
}

function mapHttpStatusToErrorCode(status: number, backendCode?: string): BaithakErrorCode {
  if (status === 401 || backendCode === 'UNAUTHORIZED') return 'UNAUTHORIZED';
  if (status === 403 || backendCode === 'FORBIDDEN') return 'FORBIDDEN';
  if (status === 404 || backendCode === 'NOT_FOUND') return 'NOT_FOUND';
  if (status === 409 || backendCode === 'REVISION_CONFLICT') return 'REVISION_CONFLICT';
  if (
    status === 422 ||
    status === 400 ||
    backendCode === 'VALIDATION_ERROR' ||
    backendCode === 'INVALID_INPUT'
  ) {
    return 'VALIDATION_ERROR';
  }
  if (status === 429 || backendCode === 'RATE_LIMITED') return 'RATE_LIMITED';
  return 'HTTP_ERROR';
}

function mapHouseholdsResponse(res: {
  revision: number;
  households?: BackendHousehold[];
  guests?: BackendGuest[];
}): { revision: number; households: Household[]; guests: Guest[] } {
  const households = (res.households ?? []).map(fromBackendHousehold);
  const pinByHh = new Map(households.map((h) => [h.id, h.pinnedTableId ?? null]));
  const guests = (res.guests ?? []).map((g) =>
    fromBackendGuest(g, g.household_id ? pinByHh.get(g.household_id) ?? null : null)
  );
  return { revision: res.revision, households, guests };
}

class HttpTransport {
  readonly apiBase: string;
  private readonly defaultHeaders?: Record<string, string>;
  private readonly getAccessToken?: () => string | null;
  private readonly onUnauthorized?: () => void;

  constructor(config: Required<Pick<BaithakBackendConfig, 'baseUrl'>> & BaithakBackendConfig) {
    this.apiBase = resolveApiBase(config.baseUrl);
    this.defaultHeaders = config.headers;
    this.getAccessToken = config.getAccessToken;
    this.onUnauthorized = config.onUnauthorized;
  }

  async request<TResponse>(options: RequestOptions): Promise<TResponse> {
    const requiresAuth = options.requiresAuth ?? true;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...this.defaultHeaders,
      ...options.extraHeaders,
    };

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    if (requiresAuth) {
      const token = options.overrideToken ?? this.getAccessToken?.() ?? null;
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      } else if (!headers.Authorization) {
        this.onUnauthorized?.();
        throw new BaithakApiError(
          'Authentication required. Please sign in to continue.',
          'UNAUTHORIZED',
          401,
          'UNAUTHORIZED'
        );
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(joinUrl(this.apiBase, options.path), {
        method: options.method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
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
      const rawText = await res.text().catch(() => '');
      let parsed: BackendErrorBody | null = null;
      try {
        parsed = rawText ? (JSON.parse(rawText) as BackendErrorBody) : null;
      } catch {
        parsed = null;
      }

      const backendCode = parsed?.error_code;
      const details = Array.isArray(parsed?.details) ? parsed.details : undefined;
      const baseMsg =
        parsed?.message ||
        parsed?.detail ||
        rawText ||
        `BAITHAK API returned status ${res.status}`;
      const fullMsg =
        details && details.length > 0 ? `${baseMsg} (${details.join('; ')})` : baseMsg;
      const code = mapHttpStatusToErrorCode(res.status, backendCode);

      if (res.status === 401 && requiresAuth) {
        this.onUnauthorized?.();
      }

      throw new BaithakApiError(fullMsg, code, res.status, backendCode, details);
    }

    try {
      return (await res.json()) as TResponse;
    } catch {
      throw new BaithakApiError(
        'Invalid JSON payload received from BAITHAK API.',
        'INVALID_RESPONSE'
      );
    }
  }
}

/**
 * Production HTTP Adapter for Cognito / Dev-Auth Organiser Authentication.
 */
export class HttpAuthAdapter implements BaithakAuthApi {
  readonly kind = 'backend-api' as const;
  private readonly http: HttpTransport;

  constructor(config: Required<Pick<BaithakBackendConfig, 'baseUrl'>> & BaithakBackendConfig) {
    this.http = new HttpTransport(config);
  }

  async register(payload: RegisterRequest): Promise<RegisterResponse> {
    const data = await this.http.request<{
      user_sub: string;
      user_confirmed: boolean;
      message: string;
    }>({
      method: 'POST',
      path: '/auth/register',
      requiresAuth: false,
      body: {
        email: payload.email,
        password: payload.password,
        name: payload.name ?? '',
      },
    });
    return {
      userSub: data.user_sub,
      userConfirmed: data.user_confirmed,
      message: data.message,
    };
  }

  async confirmRegistration(payload: ConfirmRegistrationRequest): Promise<{ message: string }> {
    return this.http.request<{ message: string }>({
      method: 'POST',
      path: '/auth/confirm',
      requiresAuth: false,
      body: {
        email: payload.email,
        confirmation_code: payload.confirmationCode,
      },
    });
  }

  async login(payload: LoginRequest): Promise<AuthSession> {
    const data = await this.http.request<{
      access_token: string;
      organiser_sub?: string;
    }>({
      method: 'POST',
      path: '/auth/login',
      requiresAuth: false,
      body: {
        email: payload.email,
        password: payload.password,
      },
    });

    if (!data.access_token) {
      throw new BaithakApiError(
        'Login response did not include an access token.',
        'INVALID_RESPONSE'
      );
    }

    let sub = data.organiser_sub ?? '';
    let resolvedEmail = payload.email.trim().toLowerCase();
    if (!sub) {
      const me = await this.http.request<OrganiserProfile>({
        method: 'GET',
        path: '/auth/me',
        requiresAuth: true,
        overrideToken: data.access_token,
      });
      sub = me.sub;
      if (me.email) resolvedEmail = me.email;
    }

    return {
      accessToken: data.access_token,
      email: resolvedEmail,
      organiserSub: sub,
    };
  }

  async logout(accessToken?: string): Promise<{ message: string }> {
    return this.http.request<{ message: string }>({
      method: 'POST',
      path: '/auth/logout',
      requiresAuth: true,
      overrideToken: accessToken,
    });
  }

  async getCurrentOrganiser(): Promise<OrganiserProfile> {
    return this.http.request<OrganiserProfile>({
      method: 'GET',
      path: '/auth/me',
      requiresAuth: true,
    });
  }
}

/**
 * Production HTTP Adapter for Event, Venue, Household, Rule & Public Lookup endpoints.
 */
export class HttpEventAdapter implements BaithakEventApi {
  readonly kind = 'backend-api' as const;
  private readonly http: HttpTransport;

  constructor(config: Required<Pick<BaithakBackendConfig, 'baseUrl'>> & BaithakBackendConfig) {
    this.http = new HttpTransport(config);
  }

  private async fetchPlansSafe(eventId: string, latestPlanVersion: number): Promise<BackendPlan[]> {
    if (latestPlanVersion <= 0) return [];
    const res = await this.http.request<{ plans: BackendPlan[] }>({
      method: 'GET',
      path: `/events/${encodeURIComponent(eventId)}/plans`,
    });
    return res.plans ?? [];
  }

  async listEvents(): Promise<WeddingProject[]> {
    const res = await this.http.request<{ events: BackendEvent[] }>({
      method: 'GET',
      path: '/events?limit=50&offset=0',
    });
    const events = res.events ?? [];
    return Promise.all(
      events.map(async (ev) => {
        const plans = await this.fetchPlansSafe(ev.id, ev.latest_plan_version);
        return fromBackendEvent(ev, plans);
      })
    );
  }

  async getEvent(eventId: string): Promise<WeddingProject> {
    const ev = await this.http.request<BackendEvent>({
      method: 'GET',
      path: `/events/${encodeURIComponent(eventId)}`,
    });
    const plans = await this.fetchPlansSafe(ev.id, ev.latest_plan_version);
    return fromBackendEvent(ev, plans);
  }

  async createEvent(payload: CreateEventPayload): Promise<WeddingProject> {
    const ev = await this.http.request<BackendEvent>({
      method: 'POST',
      path: '/events',
      body: {
        name: payload.name,
        event_date: payload.eventDate ?? '',
        city: payload.city ?? '',
        couple_names: payload.coupleNames ?? payload.name,
      },
    });
    return fromBackendEvent(ev, []);
  }

  async deleteEvent(eventId: string): Promise<void> {
    await this.http.request<{ deleted: boolean; event_id: string }>({
      method: 'DELETE',
      path: `/events/${encodeURIComponent(eventId)}`,
    });
  }

  async saveVenue(
    eventId: string,
    venue: Venue,
    expectedRevision: number
  ): Promise<WeddingProject> {
    const ev = await this.http.request<BackendEvent>({
      method: 'PUT',
      path: `/events/${encodeURIComponent(eventId)}/venue`,
      body: {
        expected_revision: expectedRevision,
        venue: toBackendVenue(venue),
      },
    });
    const plans = await this.fetchPlansSafe(ev.id, ev.latest_plan_version);
    return fromBackendEvent(ev, plans, venue.heroImage);
  }

  async syncHouseholdsAndGuests(
    eventId: string,
    guests: Guest[],
    expectedRevision: number,
    importId?: string,
    households: Household[] = []
  ): Promise<{ revision: number; households: Household[]; guests: Guest[] }> {
    const res = await this.http.request<{
      revision: number;
      households: BackendHousehold[];
      guests: BackendGuest[];
    }>({
      method: 'POST',
      path: `/events/${encodeURIComponent(eventId)}/households`,
      body: {
        expected_revision: expectedRevision,
        ...(importId ? { import_id: importId } : {}),
        households: toBackendHouseholdsPayload(guests, households),
        guests: [],
      },
    });
    return mapHouseholdsResponse(res);
  }

  async updateHouseholdPin(
    eventId: string,
    householdId: string,
    pinnedTableId: string | null,
    expectedRevision: number,
    householdGuests: Guest[] = []
  ): Promise<{ revision: number; households: Household[]; guests: Guest[] }> {
    const res = await this.http.request<{
      revision: number;
      households: BackendHousehold[];
      guests: BackendGuest[];
    }>({
      method: 'PATCH',
      path: `/events/${encodeURIComponent(eventId)}/households/${encodeURIComponent(householdId)}`,
      body: {
        expected_revision: expectedRevision,
        pinned_table_id: pinnedTableId,
        clear_pin: pinnedTableId === null,
        guests: householdGuests.map(toBackendGuestInput),
      },
    });
    return mapHouseholdsResponse(res);
  }

  async importGuestsCsv(
    eventId: string,
    csvText: string,
    expectedRevision: number,
    importId?: string
  ): Promise<{ revision: number; households: Household[]; guests: Guest[] }> {
    const res = await this.http.request<{
      revision: number;
      households: BackendHousehold[];
      guests: BackendGuest[];
    }>({
      method: 'POST',
      path: `/events/${encodeURIComponent(eventId)}/households/import-csv`,
      body: {
        expected_revision: expectedRevision,
        ...(importId ? { import_id: importId } : {}),
        csv_text: csvText,
      },
    });
    return mapHouseholdsResponse(res);
  }

  async deleteGuest(
    eventId: string,
    guestId: string,
    expectedRevision: number
  ): Promise<{ revision: number; households: Household[]; guests: Guest[] }> {
    const res = await this.http.request<{
      revision: number;
      households: BackendHousehold[];
      guests: BackendGuest[];
    }>({
      method: 'DELETE',
      path: `/events/${encodeURIComponent(eventId)}/guests/${encodeURIComponent(
        guestId
      )}?expected_revision=${expectedRevision}`,
    });
    return mapHouseholdsResponse(res);
  }

  async addRule(
    eventId: string,
    rule: Omit<SeatingRule, 'id'> & { id?: string },
    expectedRevision: number
  ): Promise<{ revision: number; rules: SeatingRule[] }> {
    const res = await this.http.request<{
      revision: number;
      rules: BackendRule[];
    }>({
      method: 'POST',
      path: `/events/${encodeURIComponent(eventId)}/rules`,
      body: toBackendRulePayload(rule, expectedRevision),
    });
    return {
      revision: res.revision,
      rules: (res.rules ?? []).map(fromBackendRule),
    };
  }

  async updateRule(
    eventId: string,
    rule: SeatingRule,
    expectedRevision: number
  ): Promise<{ revision: number; rules: SeatingRule[] }> {
    const res = await this.http.request<{
      revision: number;
      rules: BackendRule[];
    }>({
      method: 'PATCH',
      path: `/events/${encodeURIComponent(eventId)}/rules/${encodeURIComponent(rule.id)}`,
      body: toBackendRulePayload(rule, expectedRevision),
    });
    return {
      revision: res.revision,
      rules: (res.rules ?? []).map(fromBackendRule),
    };
  }

  async deleteRule(
    eventId: string,
    ruleId: string,
    expectedRevision: number
  ): Promise<{ revision: number; rules: SeatingRule[] }> {
    const res = await this.http.request<{
      revision: number;
      rules: BackendRule[];
    }>({
      method: 'DELETE',
      path: `/events/${encodeURIComponent(eventId)}/rules/${encodeURIComponent(
        ruleId
      )}?expected_revision=${expectedRevision}`,
    });
    return {
      revision: res.revision,
      rules: (res.rules ?? []).map(fromBackendRule),
    };
  }

  async validatePlacement(
    eventId: string,
    payload: ValidatePlacementPayload
  ): Promise<ValidatePlacementResult> {
    const res = await this.http.request<{
      is_valid: boolean;
      reason: string | null;
    }>({
      method: 'POST',
      path: `/events/${encodeURIComponent(eventId)}/validate-placement`,
      body: {
        guest_id: payload.guestId,
        target_table_id: payload.targetTableId,
        swap_with_guest_id: payload.swapWithGuestId ?? null,
        mode: payload.mode ?? 'respect_locks',
        ...(payload.currentGuestAssignments
          ? { current_guest_assignments: payload.currentGuestAssignments }
          : {}),
      },
    });
    return {
      isValid: Boolean(res.is_valid),
      reason: res.reason ?? null,
    };
  }

  async enablePublicLookup(
    eventId: string,
    expectedRevision: number
  ): Promise<PublicLookupStatus> {
    const res = await this.http.request<{
      event_id: string;
      revision: number;
      public_lookup_enabled: boolean;
      lookup_token: string | null;
    }>({
      method: 'POST',
      path: `/events/${encodeURIComponent(eventId)}/public-lookup/enable`,
      body: { expected_revision: expectedRevision },
    });
    return {
      eventId: res.event_id,
      revision: res.revision,
      publicLookupEnabled: res.public_lookup_enabled,
      lookupToken: res.lookup_token,
    };
  }

  async revokePublicLookup(
    eventId: string,
    expectedRevision: number
  ): Promise<PublicLookupStatus> {
    const res = await this.http.request<{
      event_id: string;
      revision: number;
      public_lookup_enabled: boolean;
      lookup_token: string | null;
    }>({
      method: 'POST',
      path: `/events/${encodeURIComponent(eventId)}/public-lookup/revoke`,
      body: { expected_revision: expectedRevision },
    });
    return {
      eventId: res.event_id,
      revision: res.revision,
      publicLookupEnabled: res.public_lookup_enabled,
      lookupToken: res.lookup_token,
    };
  }

  async findPublicSeat(token: string, guestName: string): Promise<PublicFindResult> {
    const res = await this.http.request<{
      found: boolean;
      event_name: string | null;
      guest_name: string | null;
      table_name: string | null;
      area_name: string | null;
      message: string;
    }>({
      method: 'GET',
      path: `/public/find?token=${encodeURIComponent(token)}&guest_name=${encodeURIComponent(
        guestName
      )}`,
      requiresAuth: false,
    });
    return {
      found: res.found,
      eventName: res.event_name,
      guestName: res.guest_name,
      tableName: res.table_name,
      areaName: res.area_name,
      message: res.message,
    };
  }
}

interface SolveAcceptedResponse {
  job_id: string;
  event_id: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  poll_url: string;
}

interface JobStatusResponse {
  job_id: string;
  event_id: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  solver_status: 'VALID' | 'INFEASIBLE' | 'TIMEOUT' | 'INVALID_INPUT' | null;
  plan_id: string | null;
  plan_version: number | null;
  error: string | null;
  plan: BackendPlan | null;
}

/**
 * Production HTTP Adapter for Asynchronous Seating Solver + Job Polling.
 */
export class HttpSeatingSolverAdapter implements BaithakSolverApi {
  readonly kind = 'backend-api' as const;
  private readonly http: HttpTransport;
  private readonly customSolvePath?: string;

  constructor(config: Required<Pick<BaithakBackendConfig, 'baseUrl'>> & BaithakBackendConfig) {
    this.http = new HttpTransport(config);
    this.customSolvePath = config.endpoints?.solvePath;
  }

  async solveSeating(request: SolveSeatingRequest): Promise<SolveSeatingResponse> {
    const solvePath =
      this.customSolvePath ?? `/events/${encodeURIComponent(request.wedding.id)}/solve`;

    const accepted = await this.http.request<SolveAcceptedResponse>({
      method: 'POST',
      path: solvePath,
      body: {
        mode: request.mode,
        seed: request.seed ?? 42,
        time_budget_ms: request.timeBudgetMs ?? 5000,
        ...(request.wedding.revision
          ? { expected_revision: request.wedding.revision }
          : {}),
      },
    });

    if (!accepted.job_id) {
      throw new BaithakApiError(
        'Solve request did not return a job_id.',
        'INVALID_RESPONSE'
      );
    }

    let job: JobStatusResponse | null = null;
    for (let attempt = 0; attempt < SOLVE_POLL_MAX_ATTEMPTS; attempt++) {
      const current = await this.http.request<JobStatusResponse>({
        method: 'GET',
        path: `/jobs/${encodeURIComponent(accepted.job_id)}`,
      });
      if (current.status === 'COMPLETED' || current.status === 'FAILED') {
        job = current;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, SOLVE_POLL_INTERVAL_MS));
    }

    if (!job) {
      throw new BaithakApiError(
        'Timed out waiting for solver job to complete.',
        'NETWORK_ERROR'
      );
    }

    if (job.status === 'FAILED') {
      throw new BaithakApiError(
        job.error || 'Seating optimization job failed.',
        'HTTP_ERROR',
        500,
        'SOLVE_FAILED'
      );
    }

    if (job.solver_status !== 'VALID' || !job.plan) {
      const statusLabel = job.solver_status ?? 'UNKNOWN';
      const errCode: BaithakErrorCode =
        statusLabel === 'INVALID_INPUT' ? 'VALIDATION_ERROR' : 'HTTP_ERROR';
      throw new BaithakApiError(
        job.error ||
          (statusLabel === 'TIMEOUT'
            ? 'Solver time budget elapsed before finding a proven solution (TIMEOUT).'
            : `Solver finished with status ${statusLabel}.`),
        errCode,
        undefined,
        statusLabel
      );
    }

    const updatedGuests = applyBackendPlanToGuests(
      job.plan,
      request.wedding.guests,
      request.wedding.households ?? []
    );
    const enabledRulesCount = request.wedding.rules.filter((r) => r.enabled).length;
    const summary = fromBackendPlanToSummary(job.plan, enabledRulesCount);
    const versionSnapshot = fromBackendPlanToVersion(
      job.plan,
      updatedGuests,
      request.wedding.venue
    );

    let nextRevision = (request.wedding.revision ?? 1) + 1;
    try {
      const refreshed = await this.http.request<BackendEvent>({
        method: 'GET',
        path: `/events/${encodeURIComponent(request.wedding.id)}`,
      });
      nextRevision = refreshed.revision;
    } catch {
      // Keep expected incremented revision if follow-up read fails
    }

    return {
      updatedGuests,
      summary,
      adapterOrigin: 'backend-api',
      revision: nextRevision,
      versionSnapshot,
    };
  }
}

/**
 * Production HTTP Adapter for Late-RSVP Minimal-Disruption Repair.
 */
export class HttpSeatingRepairAdapter implements BaithakRepairApi {
  readonly kind = 'backend-api' as const;
  private readonly http: HttpTransport;
  private readonly customRepairPath?: string;

  constructor(config: Required<Pick<BaithakBackendConfig, 'baseUrl'>> & BaithakBackendConfig) {
    this.http = new HttpTransport(config);
    this.customRepairPath = config.endpoints?.repairPath;
  }

  async generateRepairProposal(request: RepairPlanRequest): Promise<RepairProposal> {
    const repairPath =
      this.customRepairPath ?? `/events/${encodeURIComponent(request.wedding.id)}/repair`;

    const data = await this.http.request<{
      proposal: {
        repair_id: string;
        status: 'VALID' | 'INFEASIBLE' | 'TIMEOUT' | 'INVALID_INPUT';
        notes: string;
        previous_version?: number | null;
        hard_violations_before: number;
        hard_violations_after: number;
        soft_score_before?: number;
        soft_score_after?: number;
        disruption_score?: number;
      };
      new_plan?: BackendPlan | null;
    }>({
      method: 'POST',
      path: repairPath,
      body: {
        expected_revision: request.wedding.revision ?? 1,
        ...(request.baselineVersion?.backendPlanId
          ? { previous_plan_id: request.baselineVersion.backendPlanId }
          : request.baselineVersion?.versionNumber
          ? { previous_version: request.baselineVersion.versionNumber }
          : {}),
        mode: request.mode,
        seed: request.seed ?? 42,
        time_budget_ms: request.timeBudgetMs ?? 5000,
        apply: request.apply ?? false,
      },
    });

    if (!data.proposal) {
      throw new BaithakApiError(
        'Repair response did not include a proposal payload.',
        'INVALID_RESPONSE'
      );
    }

    if (data.proposal.status !== 'VALID') {
      throw new BaithakApiError(
        data.proposal.notes || `Repair finished with status ${data.proposal.status}.`,
        data.proposal.status === 'INVALID_INPUT' ? 'VALIDATION_ERROR' : 'HTTP_ERROR',
        undefined,
        data.proposal.status
      );
    }

    return fromBackendRepairToProposal(request.wedding, data, request.mode);
  }
}

/**
 * Production HTTP Adapter for Immutable Plan History & Restore.
 */
export class HttpVersionHistoryAdapter implements BaithakVersionApi {
  readonly kind = 'backend-api' as const;
  private readonly http: HttpTransport;
  private readonly customVersionsPath?: string;

  constructor(config: Required<Pick<BaithakBackendConfig, 'baseUrl'>> & BaithakBackendConfig) {
    this.http = new HttpTransport(config);
    this.customVersionsPath = config.endpoints?.versionsPath;
  }

  async listVersions(wedding: WeddingProject): Promise<SeatingVersion[]> {
    const path =
      this.customVersionsPath ?? `/events/${encodeURIComponent(wedding.id)}/plans`;
    const data = await this.http.request<{ plans: BackendPlan[] }>({
      method: 'GET',
      path,
    });
    if (!Array.isArray(data.plans)) {
      throw new BaithakApiError('Invalid plan history response from API.', 'INVALID_RESPONSE');
    }
    return data.plans.map((p) =>
      fromBackendPlanToVersion(p, wedding.guests, wedding.venue)
    );
  }

  async createVersionSnapshot(_request: SaveVersionRequest): Promise<SeatingVersion> {
    throw new BaithakApiError(
      'Manual checkpoint creation is not exposed as a standalone backend endpoint; run Solve, Repair, or Restore to create a new immutable plan version.',
      'NOT_FOUND',
      404,
      'UNSUPPORTED_OPERATION'
    );
  }

  async restoreVersion(request: RestoreVersionRequest): Promise<RestoreVersionResponse> {
    const matchingVersion = (request.wedding.versions ?? []).find(
      (v) => v.id === request.versionId || v.backendPlanId === request.versionId
    );
    const planRef = matchingVersion?.backendPlanId ?? request.versionId;

    const restoredPlan = await this.http.request<BackendPlan>({
      method: 'POST',
      path: `/events/${encodeURIComponent(request.wedding.id)}/plans/${encodeURIComponent(
        planRef
      )}/restore`,
      body: {
        expected_revision: request.wedding.revision ?? 1,
      },
    });

    const restoredGuests = applyBackendPlanToGuests(
      restoredPlan,
      request.wedding.guests,
      request.wedding.households ?? []
    );
    const version = fromBackendPlanToVersion(
      restoredPlan,
      restoredGuests,
      request.wedding.venue
    );

    return {
      version,
      restoredGuests,
      revision: (request.wedding.revision ?? 1) + 1,
    };
  }
}
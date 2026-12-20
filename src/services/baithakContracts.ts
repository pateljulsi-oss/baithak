import {
  evaluateSeatingPlan,
  evaluateSoftScoreForWedding,
  runSeatingSolver,
} from '../engine/seatingSolver';
import {
  AuthSession,
  Guest,
  Household,
  MovedGuestRecord,
  RepairGuestDelta,
  RepairProposal,
  SeatingRule,
  SeatingVersion,
  SeatingVersionAssignment,
  SoftScoreBreakdown,
  SolverRunSummary,
  Venue,
  WeddingProject,
} from '../types/baithak';

export type AdapterKind = 'local-adapter' | 'backend-api';

export interface SolveSeatingRequest {
  wedding: WeddingProject;
  mode: 'respect_locks' | 'full_reoptimize';
  seed?: number;
  timeBudgetMs?: number;
}

export interface SolveSeatingResponse {
  updatedGuests: Guest[];
  summary: SolverRunSummary;
  adapterOrigin: AdapterKind;
  revision?: number;
  versionSnapshot?: SeatingVersion;
}

export interface RepairPlanRequest {
  wedding: WeddingProject;
  mode: 'respect_locks' | 'full_reoptimize';
  baselineVersion?: SeatingVersion | null;
  apply?: boolean;
  seed?: number;
  timeBudgetMs?: number;
}

export interface SaveVersionRequest {
  wedding: WeddingProject;
  label: string;
  source: SeatingVersion['source'];
}

export interface RestoreVersionRequest {
  wedding: WeddingProject;
  versionId: string;
}

export interface RestoreVersionResponse {
  version: SeatingVersion;
  restoredGuests: Guest[];
  revision?: number;
}

export interface RegisterRequest {
  email: string;
  password: string;
  name?: string;
}

export interface RegisterResponse {
  userSub: string;
  userConfirmed: boolean;
  message: string;
}

export interface ConfirmRegistrationRequest {
  email: string;
  confirmationCode: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface OrganiserProfile {
  sub: string;
  email: string;
  username: string;
}

export interface CreateEventPayload {
  name: string;
  coupleNames?: string;
  eventDate?: string;
  city?: string;
}

export interface PublicLookupStatus {
  eventId: string;
  revision: number;
  publicLookupEnabled: boolean;
  lookupToken: string | null;
}

export interface PublicFindResult {
  found: boolean;
  eventName: string | null;
  guestName: string | null;
  tableName: string | null;
  areaName: string | null;
  message: string;
}

export interface ValidatePlacementPayload {
  guestId: string;
  targetTableId: string | null;
  swapWithGuestId?: string | null;
  mode?: 'respect_locks' | 'full_reoptimize';
  currentGuestAssignments?: Record<string, string | null>;
}

export interface ValidatePlacementResult {
  isValid: boolean;
  reason: string | null;
}

export interface BaithakAuthApi {
  readonly kind: AdapterKind;
  register(payload: RegisterRequest): Promise<RegisterResponse>;
  confirmRegistration(payload: ConfirmRegistrationRequest): Promise<{ message: string }>;
  login(payload: LoginRequest): Promise<AuthSession>;
  logout(accessToken?: string): Promise<{ message: string }>;
  getCurrentOrganiser(): Promise<OrganiserProfile>;
}

export interface BaithakEventApi {
  readonly kind: AdapterKind;
  listEvents(): Promise<WeddingProject[]>;
  getEvent(eventId: string): Promise<WeddingProject>;
  createEvent(payload: CreateEventPayload): Promise<WeddingProject>;
  deleteEvent(eventId: string): Promise<void>;
  saveVenue(eventId: string, venue: Venue, expectedRevision: number): Promise<WeddingProject>;
  syncHouseholdsAndGuests(
    eventId: string,
    guests: Guest[],
    expectedRevision: number,
    importId?: string,
    households?: Household[]
  ): Promise<{ revision: number; households: Household[]; guests: Guest[] }>;
  updateHouseholdPin(
    eventId: string,
    householdId: string,
    pinnedTableId: string | null,
    expectedRevision: number,
    householdGuests?: Guest[]
  ): Promise<{ revision: number; households: Household[]; guests: Guest[] }>;
  importGuestsCsv(
    eventId: string,
    csvText: string,
    expectedRevision: number,
    importId?: string
  ): Promise<{ revision: number; households: Household[]; guests: Guest[] }>;
  deleteGuest(
    eventId: string,
    guestId: string,
    expectedRevision: number
  ): Promise<{ revision: number; households: Household[]; guests: Guest[] }>;
  addRule(
    eventId: string,
    rule: Omit<SeatingRule, 'id'> & { id?: string },
    expectedRevision: number
  ): Promise<{ revision: number; rules: SeatingRule[] }>;
  updateRule(
    eventId: string,
    rule: SeatingRule,
    expectedRevision: number
  ): Promise<{ revision: number; rules: SeatingRule[] }>;
  deleteRule(
    eventId: string,
    ruleId: string,
    expectedRevision: number
  ): Promise<{ revision: number; rules: SeatingRule[] }>;
  validatePlacement(
    eventId: string,
    payload: ValidatePlacementPayload
  ): Promise<ValidatePlacementResult>;
  enablePublicLookup(eventId: string, expectedRevision: number): Promise<PublicLookupStatus>;
  revokePublicLookup(eventId: string, expectedRevision: number): Promise<PublicLookupStatus>;
  findPublicSeat(token: string, guestName: string): Promise<PublicFindResult>;
}

/**
 * Typed Backend Service Contracts for BAITHAK.
 */
export interface BaithakSolverApi {
  readonly kind: AdapterKind;
  solveSeating(request: SolveSeatingRequest): Promise<SolveSeatingResponse>;
}

export interface BaithakRepairApi {
  readonly kind: AdapterKind;
  generateRepairProposal(request: RepairPlanRequest): Promise<RepairProposal>;
}

export interface BaithakVersionApi {
  readonly kind: AdapterKind;
  listVersions(wedding: WeddingProject): Promise<SeatingVersion[]>;
  createVersionSnapshot(request: SaveVersionRequest): Promise<SeatingVersion>;
  restoreVersion(request: RestoreVersionRequest): Promise<RestoreVersionResponse>;
}

export type BaithakErrorCode =
  | 'NETWORK_ERROR'
  | 'HTTP_ERROR'
  | 'INVALID_RESPONSE'
  | 'NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'REVISION_CONFLICT'
  | 'VALIDATION_ERROR'
  | 'RATE_LIMITED';

export class BaithakApiError extends Error {
  readonly status?: number;
  readonly code: BaithakErrorCode;
  readonly backendErrorCode?: string;
  readonly details?: string[];

  constructor(
    message: string,
    code: BaithakErrorCode,
    status?: number,
    backendErrorCode?: string,
    details?: string[]
  ) {
    super(message);
    this.name = 'BaithakApiError';
    this.code = code;
    this.status = status;
    this.backendErrorCode = backendErrorCode;
    this.details = details;
  }
}

export interface BaithakBackendEndpoints {
  solvePath?: string;
  repairPath?: string;
  versionsPath?: string;
}

export interface BaithakBackendConfig {
  baseUrl?: string;
  endpoints?: BaithakBackendEndpoints;
  headers?: Record<string, string>;
  getAccessToken?: () => string | null;
  onUnauthorized?: () => void;
}

function buildAssignmentsList(wedding: WeddingProject): SeatingVersionAssignment[] {
  const tablesMap = new Map(wedding.venue.tables.map((t) => [t.id, t]));
  return wedding.guests.map((g) => ({
    guestId: g.id,
    guestName: g.fullName,
    familyGroup: g.familyGroup,
    assignedTableId: g.assignedTableId,
    assignedTableName: g.assignedTableId ? tablesMap.get(g.assignedTableId)?.name ?? null : null,
    lockedSeat: g.lockedSeat,
    assignmentReason: g.assignmentReason,
  }));
}

export function createSnapshotFromWedding(
  wedding: WeddingProject,
  versionNumber: number,
  label: string,
  source: SeatingVersion['source'],
  adapterOrigin: AdapterKind = 'local-adapter',
  softScore?: SoftScoreBreakdown
): SeatingVersion {
  const evaluation = evaluateSeatingPlan(wedding);
  const seatedCount = evaluation.activeGuests.filter((g) => Boolean(g.assignedTableId)).length;
  const resolvedSoftScore =
    softScore ??
    (adapterOrigin === 'local-adapter'
      ? evaluateSoftScoreForWedding(wedding)
      : wedding.lastSolverRun?.softScore);

  return {
    id: `ver-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    versionNumber,
    label,
    createdAt: new Date().toISOString(),
    source,
    adapterOrigin,
    guestAssignments: buildAssignmentsList(wedding),
    summary: {
      seatedCount,
      unassignedCount: evaluation.unassignedGuests.length,
      conflictCount: evaluation.conflicts.length,
      totalGuests: wedding.guests.length,
    },
    softScore: resolvedSoftScore,
  };
}

export function computeRepairDiff(
  wedding: WeddingProject,
  previousGuests: Guest[],
  proposedGuests: Guest[],
  mode: 'respect_locks' | 'full_reoptimize',
  baselineLabel: string,
  adapterOrigin: AdapterKind,
  adapterNotice: string,
  notes: string,
  scoreMetrics?: {
    softScoreBefore?: number;
    softScoreAfter?: number;
    disruptionScore?: number;
  }
): RepairProposal {
  const tablesMap = new Map(wedding.venue.tables.map((t) => [t.id, t]));
  const prevMap = new Map(previousGuests.map((g) => [g.id, g]));
  const nextMap = new Map(proposedGuests.map((g) => [g.id, g]));

  const movedGuests: MovedGuestRecord[] = [];
  const addedGuests: RepairGuestDelta[] = [];
  const removedGuests: RepairGuestDelta[] = [];
  let unchangedCount = 0;

  for (const nextGuest of proposedGuests) {
    const prevGuest = prevMap.get(nextGuest.id);
    if (!prevGuest) {
      addedGuests.push({
        guestId: nextGuest.id,
        guestName: nextGuest.fullName,
        familyGroup: nextGuest.familyGroup,
        tableId: nextGuest.assignedTableId,
        tableName: nextGuest.assignedTableId
          ? tablesMap.get(nextGuest.assignedTableId)?.name ?? null
          : null,
        reason: 'Added to celebration list',
      });
      continue;
    }

    const prevTableId = prevGuest.assignedTableId ?? null;
    const nextTableId = nextGuest.assignedTableId ?? null;

    if (!prevTableId && nextTableId) {
      addedGuests.push({
        guestId: nextGuest.id,
        guestName: nextGuest.fullName,
        familyGroup: nextGuest.familyGroup,
        tableId: nextTableId,
        tableName: tablesMap.get(nextTableId)?.name ?? null,
        reason: nextGuest.assignmentReason ?? 'Newly seated in repair pass',
      });
    } else if (prevTableId && !nextTableId) {
      removedGuests.push({
        guestId: nextGuest.id,
        guestName: nextGuest.fullName,
        familyGroup: nextGuest.familyGroup,
        tableId: prevTableId,
        tableName: tablesMap.get(prevTableId)?.name ?? null,
        reason:
          nextGuest.rsvpStatus === 'Declined'
            ? 'Declined RSVP'
            : nextGuest.assignmentReason ?? 'Unassigned due to constraint conflict',
      });
    } else if (prevTableId !== nextTableId) {
      movedGuests.push({
        guestId: nextGuest.id,
        guestName: nextGuest.fullName,
        familyGroup: nextGuest.familyGroup,
        fromTableId: prevTableId,
        fromTableName: prevTableId ? tablesMap.get(prevTableId)?.name ?? null : null,
        toTableId: nextTableId,
        toTableName: nextTableId ? tablesMap.get(nextTableId)?.name ?? null : null,
        reason: nextGuest.assignmentReason,
      });
    } else {
      unchangedCount++;
    }
  }

  for (const prevGuest of previousGuests) {
    if (!nextMap.has(prevGuest.id)) {
      removedGuests.push({
        guestId: prevGuest.id,
        guestName: prevGuest.fullName,
        familyGroup: prevGuest.familyGroup,
        tableId: prevGuest.assignedTableId,
        tableName: prevGuest.assignedTableId
          ? tablesMap.get(prevGuest.assignedTableId)?.name ?? null
          : null,
        reason: 'Removed from guest list',
      });
    }
  }

  const evalBefore = evaluateSeatingPlan({ ...wedding, guests: previousGuests });
  const evalAfter = evaluateSeatingPlan({ ...wedding, guests: proposedGuests });

  return {
    id: `rep-${Date.now()}`,
    generatedAt: new Date().toISOString(),
    mode,
    adapterOrigin,
    adapterNotice,
    baselineLabel,
    previousGuests,
    proposedGuests,
    movedGuests,
    addedGuests,
    removedGuests,
    unchangedCount,
    conflictsBefore: evalBefore.conflicts.length,
    conflictsAfter: evalAfter.conflicts.length,
    unassignedBefore: evalBefore.unassignedGuests.length,
    unassignedAfter: evalAfter.unassignedGuests.length,
    rulesSatisfiedBefore: evalBefore.rulesSatisfied,
    rulesSatisfiedAfter: evalAfter.rulesSatisfied,
    rulesEvaluated: evalAfter.rulesEvaluated,
    softScoreBefore: scoreMetrics?.softScoreBefore,
    softScoreAfter: scoreMetrics?.softScoreAfter,
    disruptionScore: scoreMetrics?.disruptionScore,
    notes,
  };
}

export function reconstructGuestsFromVersion(
  wedding: WeddingProject,
  version: SeatingVersion
): Guest[] {
  const validTableIds = new Set(wedding.venue.tables.map((t) => t.id));
  const assignmentMap = new Map(version.guestAssignments.map((a) => [a.guestId, a]));

  return wedding.guests.map((g) => {
    if (g.rsvpStatus === 'Declined') {
      return { ...g, assignedTableId: null, lockedSeat: false };
    }
    const snap = assignmentMap.get(g.id);
    if (!snap) {
      return {
        ...g,
        assignedTableId: null,
        lockedSeat: false,
        assignmentReason: `Added after v${version.versionNumber}`,
      };
    }
    const tableExists = Boolean(snap.assignedTableId && validTableIds.has(snap.assignedTableId));
    return {
      ...g,
      assignedTableId: tableExists ? snap.assignedTableId : null,
      lockedSeat: tableExists ? snap.lockedSeat : false,
      assignmentReason: tableExists
        ? snap.assignmentReason ?? g.assignmentReason
        : 'Table from snapshot no longer exists',
    };
  });
}

export { evaluateSeatingPlan, evaluateSoftScoreForWedding, runSeatingSolver };
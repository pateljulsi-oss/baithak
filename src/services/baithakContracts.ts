import { evaluateSeatingPlan, runSeatingSolver } from '../engine/seatingSolver';
import {
  Guest,
  MovedGuestRecord,
  RepairGuestDelta,
  RepairProposal,
  SeatingVersion,
  SeatingVersionAssignment,
  SolverRunSummary,
  WeddingProject,
} from '../types/baithak';

export type AdapterKind = 'local-adapter' | 'backend-api';

export interface SolveSeatingRequest {
  wedding: WeddingProject;
  mode: 'respect_locks' | 'full_reoptimize';
}

export interface SolveSeatingResponse {
  updatedGuests: Guest[];
  summary: SolverRunSummary;
  adapterOrigin: AdapterKind;
}

export interface RepairPlanRequest {
  wedding: WeddingProject;
  mode: 'respect_locks' | 'full_reoptimize';
  baselineVersion?: SeatingVersion | null;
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
}

/**
 * Typed Backend Service Contracts for BAITHAK.
 * Local adapters implement these for browser-only operation; HTTP adapters
 * implement these against a configured backend API (`VITE_BAITHAK_API_BASE_URL`).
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

export class BaithakApiError extends Error {
  readonly status?: number;
  readonly code: 'NETWORK_ERROR' | 'HTTP_ERROR' | 'INVALID_RESPONSE' | 'NOT_FOUND';

  constructor(
    message: string,
    code: 'NETWORK_ERROR' | 'HTTP_ERROR' | 'INVALID_RESPONSE' | 'NOT_FOUND',
    status?: number
  ) {
    super(message);
    this.name = 'BaithakApiError';
    this.code = code;
    this.status = status;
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
  adapterOrigin: AdapterKind = 'local-adapter'
): SeatingVersion {
  const evaluation = evaluateSeatingPlan(wedding);
  const seatedCount = evaluation.activeGuests.filter((g) => Boolean(g.assignedTableId)).length;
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
  notes: string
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

export { evaluateSeatingPlan, runSeatingSolver };

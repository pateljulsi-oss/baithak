import { evaluateSoftScoreForWedding, runSeatingSolver } from '../engine/seatingSolver';
import { Guest, RepairProposal, SeatingVersion, WeddingProject } from '../types/baithak';
import {
  BaithakApiError,
  BaithakRepairApi,
  BaithakSolverApi,
  BaithakVersionApi,
  computeRepairDiff,
  createSnapshotFromWedding,
  reconstructGuestsFromVersion,
  RepairPlanRequest,
  RestoreVersionRequest,
  RestoreVersionResponse,
  SaveVersionRequest,
  SolveSeatingRequest,
  SolveSeatingResponse,
} from './baithakContracts';

/**
 * Local Frontend Adapter for deterministic Seating Solver execution.
 */
export class LocalSeatingSolverAdapter implements BaithakSolverApi {
  readonly kind = 'local-adapter' as const;

  async solveSeating(request: SolveSeatingRequest): Promise<SolveSeatingResponse> {
    const result = runSeatingSolver(request.wedding, request.mode);
    return {
      updatedGuests: result.updatedGuests,
      summary: result.summary,
      adapterOrigin: 'local-adapter',
    };
  }
}

/**
 * Local Frontend Adapter for Repair Mode diff previews.
 */
export class LocalSeatingRepairAdapter implements BaithakRepairApi {
  readonly kind = 'local-adapter' as const;

  async generateRepairProposal(request: RepairPlanRequest): Promise<RepairProposal> {
    const { wedding, mode, baselineVersion } = request;

    const baselineGuests = baselineVersion
      ? reconstructGuestsFromVersion(wedding, baselineVersion)
      : wedding.guests;
    const baselineLabel = baselineVersion
      ? `v${baselineVersion.versionNumber} · ${baselineVersion.label}`
      : 'Current Live Plan';

    const solverResult = runSeatingSolver({ ...wedding, guests: baselineGuests }, mode);
    const beforeScore = evaluateSoftScoreForWedding({ ...wedding, guests: baselineGuests });
    const afterScore = evaluateSoftScoreForWedding(
      { ...wedding, guests: solverResult.updatedGuests },
      baselineGuests
    );

    return computeRepairDiff(
      wedding,
      baselineGuests,
      solverResult.updatedGuests,
      mode,
      baselineLabel,
      'local-adapter',
      'Generated locally by the browser Repair Adapter (backend repair API not configured).',
      solverResult.summary.notes,
      {
        softScoreBefore: beforeScore.totalScore,
        softScoreAfter: afterScore.totalScore,
        disruptionScore: afterScore.disruptionPenalty,
      }
    );
  }
}

/**
 * Local Frontend Adapter for Version History persistence in browser workspace state.
 */
export class LocalVersionHistoryAdapter implements BaithakVersionApi {
  readonly kind = 'local-adapter' as const;

  async listVersions(wedding: WeddingProject): Promise<SeatingVersion[]> {
    return [...(wedding.versions ?? [])].sort((a, b) => b.versionNumber - a.versionNumber);
  }

  async createVersionSnapshot(request: SaveVersionRequest): Promise<SeatingVersion> {
    const existing = request.wedding.versions ?? [];
    const nextNumber =
      existing.length > 0 ? Math.max(...existing.map((v) => v.versionNumber)) + 1 : 1;
    return createSnapshotFromWedding(
      request.wedding,
      nextNumber,
      request.label.trim() || `Plan Snapshot v${nextNumber}`,
      request.source,
      'local-adapter'
    );
  }

  async restoreVersion(request: RestoreVersionRequest): Promise<RestoreVersionResponse> {
    const version = (request.wedding.versions ?? []).find((v) => v.id === request.versionId);
    if (!version) {
      throw new BaithakApiError(
        'Requested seating version could not be found.',
        'NOT_FOUND'
      );
    }

    const validTableIds = new Set(request.wedding.venue.tables.map((t) => t.id));
    const snapMap = new Map(version.guestAssignments.map((a) => [a.guestId, a]));

    const restoredGuests: Guest[] = request.wedding.guests.map((g) => {
      if (g.rsvpStatus === 'Declined') {
        return { ...g, assignedTableId: null, lockedSeat: false };
      }
      const snap = snapMap.get(g.id);
      if (!snap) {
        return {
          ...g,
          assignedTableId: null,
          lockedSeat: false,
          assignmentReason: `Added after v${version.versionNumber}`,
        };
      }
      const tableExists = snap.assignedTableId && validTableIds.has(snap.assignedTableId);
      return {
        ...g,
        assignedTableId: tableExists ? snap.assignedTableId : null,
        lockedSeat: tableExists ? snap.lockedSeat : false,
        assignmentReason: tableExists
          ? snap.assignmentReason ?? `Restored from v${version.versionNumber}`
          : 'Table from snapshot no longer exists',
      };
    });

    return { version, restoredGuests };
  }
}
import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  Compass,
  GitCompareArrows,
  History,
  Info,
  Sparkles,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useBaithak } from '../context/BaithakContext';
import { isGuestActiveForSeating, suggestTablesForGuest } from '../engine/seatingSolver';
import { VersionTimelinePanel } from '../components/versions/VersionHistoryModal';

function formatOptScore(val: number | undefined): string {
  return typeof val === 'number' && Number.isFinite(val) ? val.toFixed(1) : '—';
}

export const RepairReviewPage: React.FC = () => {
  const {
    activeWedding,
    evaluation,
    versions,
    backendConfigured,
    isSolving,
    apiError,
    clearApiError,
    repairProposal,
    isGeneratingRepair,
    generateRepairProposal,
    applyRepairProposal,
    discardRepairProposal,
    assignGuestToTable,
    executeSolver,
    navigateTo,
  } = useBaithak();

  const [repairMode, setRepairMode] = useState<'respect_locks' | 'full_reoptimize'>('respect_locks');
  const [baselineVersionId, setBaselineVersionId] = useState<string>('live');
  const [activeTab, setActiveTab] = useState<'repair' | 'conflicts' | 'versions'>('repair');

  useEffect(() => {
    setBaselineVersionId('live');
    setActiveTab('repair');
  }, [activeWedding.id]);

  const guestsMap = new Map(activeWedding.guests.map((g) => [g.id, g]));
  const tablesMap = new Map(activeWedding.venue.tables.map((t) => [t.id, t]));
  const totalIssues = evaluation.conflicts.length + evaluation.unassignedGuests.length;

  const movedGuestIdSet = useMemo(
    () => new Set(repairProposal?.movedGuests.map((m) => m.guestId) ?? []),
    [repairProposal]
  );
  const addedGuestIdSet = useMemo(
    () => new Set(repairProposal?.addedGuests.map((a) => a.guestId) ?? []),
    [repairProposal]
  );
  const removedGuestIdSet = useMemo(
    () => new Set(repairProposal?.removedGuests.map((r) => r.guestId) ?? []),
    [repairProposal]
  );

  const handleGenerateRepair = () => {
    void generateRepairProposal(
      repairMode,
      baselineVersionId === 'live' ? undefined : baselineVersionId
    );
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-[#302C27]">
            Repair &amp; Review
          </h1>
          <p className="mt-1 text-sm text-[#8D7B68]">
            Compare proposed repairs side-by-side, inspect moved guests, resolve conflicts, and
            manage seating version history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={isSolving || activeWedding.venue.tables.length === 0}
            onClick={() => void executeSolver('respect_locks')}
            className="inline-flex items-center gap-2 rounded-lg bg-[#B68A50] px-4 py-2 text-sm font-medium text-[#FFFDF8] hover:bg-[#9C733E] disabled:opacity-60 whitespace-nowrap"
          >
            <Compass className="h-4 w-4" />
            <span>{isSolving ? 'Solving...' : 'Auto-Resolve with Solver'}</span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo('share-export')}
            className="inline-flex items-center gap-2 rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA] whitespace-nowrap"
          >
            <span>Proceed to Export</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {apiError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-[#A93B32]/45 bg-[#A93B32]/8 px-4 py-3 text-xs text-[#A93B32]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{apiError}</span>
          </div>
          <button
            type="button"
            onClick={clearApiError}
            aria-label="Dismiss error"
            className="rounded-md p-1 hover:bg-[#A93B32]/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Overall Readiness Banner */}
      <section className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            {totalIssues === 0 ? (
              <CheckCircle2 className="h-6 w-6 text-[#2E6B4E] shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="h-6 w-6 text-[#B4691E] shrink-0 mt-0.5" />
            )}
            <div>
              <h2 className="font-editorial text-2xl font-semibold text-[#302C27]">
                {totalIssues === 0
                  ? 'Seating Plan Ready for Celebration'
                  : `${totalIssues} Item(s) Require Planner Review`}
              </h2>
              <p className="mt-1 text-sm text-[#8D7B68] tabular-nums">
                {evaluation.conflicts.length} active rule or capacity conflict(s) ·{' '}
                {evaluation.unassignedGuests.length} unassigned active guest(s) ·{' '}
                {evaluation.rulesSatisfied} of {evaluation.rulesEvaluated} rules satisfied
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigateTo('seating-plan')}
              className="rounded-lg border border-[#D9C5A5] px-4 py-2 text-xs font-medium text-[#302C27] hover:bg-[#F7F3EA] whitespace-nowrap"
            >
              Open Floorplan
            </button>
          </div>
        </div>
      </section>

      {/* Workspace Mode Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto border-b border-[#D9C5A5]">
        <button
          type="button"
          onClick={() => setActiveTab('repair')}
          className={`inline-flex shrink-0 items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'repair'
              ? 'border-[#B68A50] text-[#302C27]'
              : 'border-transparent text-[#8D7B68] hover:text-[#302C27]'
          }`}
        >
          <GitCompareArrows className="h-4 w-4 text-[#B68A50]" />
          <span>Repair Mode Comparison</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('conflicts')}
          className={`inline-flex shrink-0 items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'conflicts'
              ? 'border-[#B68A50] text-[#302C27]'
              : 'border-transparent text-[#8D7B68] hover:text-[#302C27]'
          }`}
        >
          <AlertTriangle className="h-4 w-4 text-[#B4691E]" />
          <span className="tabular-nums">Conflicts &amp; Audit ({totalIssues})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('versions')}
          className={`inline-flex shrink-0 items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'versions'
              ? 'border-[#B68A50] text-[#302C27]'
              : 'border-transparent text-[#8D7B68] hover:text-[#302C27]'
          }`}
        >
          <History className="h-4 w-4 text-[#35463D]" />
          <span className="tabular-nums">Version History ({versions.length})</span>
        </button>
      </div>

      {/* TAB 1: Repair Mode Comparison Interface */}
      {activeTab === 'repair' && (
        <section className="space-y-6">
          {/* Repair Control Card */}
          <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="font-editorial text-2xl font-semibold text-[#302C27]">
                  Repair Proposal Generator
                </h2>
                <p className="mt-1 text-xs text-[#8D7B68] max-w-2xl">
                  Preview seating changes against a baseline before committing them. Highlights
                  moved, newly seated, and unassigned guests side-by-side.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#D9C5A5] bg-[#F7F3EA] px-3 py-1.5 text-[11px] font-medium text-[#302C27]">
                <Info className="h-3.5 w-3.5 text-[#B68A50]" />
                {backendConfigured
                  ? 'Connected: Backend Repair API'
                  : 'Local Preview Adapter · Ready for Backend Repair API'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                  Baseline Plan to Compare
                </label>
                <select
                  aria-label="Baseline version for repair comparison"
                  value={baselineVersionId}
                  onChange={(e) => setBaselineVersionId(e.target.value)}
                  className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                >
                  <option value="live">Current Live Seating Plan</option>
                  {versions.map((v) => (
                    <option key={v.id} value={v.id}>
                      v{v.versionNumber} · {v.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-5">
                <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                  Repair Strategy
                </label>
                <div className="grid grid-cols-2 gap-2 rounded-lg bg-[#F7F3EA] p-1">
                  <button
                    type="button"
                    onClick={() => setRepairMode('respect_locks')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      repairMode === 'respect_locks'
                        ? 'bg-[#FFFDF8] text-[#302C27] shadow-xs'
                        : 'text-[#8D7B68] hover:text-[#302C27]'
                    }`}
                  >
                    Preserve Locked Seats
                  </button>
                  <button
                    type="button"
                    onClick={() => setRepairMode('full_reoptimize')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      repairMode === 'full_reoptimize'
                        ? 'bg-[#FFFDF8] text-[#302C27] shadow-xs'
                        : 'text-[#8D7B68] hover:text-[#302C27]'
                    }`}
                  >
                    Full Re-Optimization
                  </button>
                </div>
              </div>

              <div className="md:col-span-3">
                <button
                  type="button"
                  disabled={isGeneratingRepair || activeWedding.venue.tables.length === 0}
                  onClick={handleGenerateRepair}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#35463D] px-4 py-2.5 text-sm font-medium text-[#FFFDF8] hover:bg-[#2A3830] disabled:opacity-55 whitespace-nowrap"
                >
                  <Sparkles className="h-4 w-4 text-[#D9C5A5]" />
                  <span>{isGeneratingRepair ? 'Computing Diff...' : 'Preview Repair Plan'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Active Repair Proposal Diff */}
          {!repairProposal ? (
            <div className="rounded-xl border border-dashed border-[#D9C5A5] bg-[#FFFDF8] p-8 text-center">
              <GitCompareArrows className="mx-auto h-6 w-6 text-[#B68A50]" />
              <p className="mt-2 font-editorial text-2xl font-semibold text-[#302C27]">
                No repair preview generated yet
              </p>
              <p className="mt-1 text-xs text-[#8D7B68] max-w-lg mx-auto">
                Click &ldquo;Preview Repair Plan&rdquo; above to compute an old-vs-updated seating
                diff with movement statistics before touching your live arrangement.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Adapter Notice + Apply / Discard Bar */}
              <div className="rounded-xl border border-[#B68A50]/60 bg-[#F7F3EA]/80 p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold text-[#8C6432]">
                    {repairProposal.adapterOrigin === 'backend-api'
                      ? 'Backend Repair Result'
                      : 'Local Repair Preview (Local Adapter)'}{' '}
                    · Baseline: {repairProposal.baselineLabel}
                  </p>
                  <p className="mt-0.5 text-xs text-[#302C27]">{repairProposal.adapterNotice}</p>
                  <p className="mt-1 text-xs text-[#8D7B68]">{repairProposal.notes}</p>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={discardRepairProposal}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-4 py-2 text-xs font-medium text-[#302C27] hover:bg-[#F7F3EA]"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Discard</span>
                  </button>
                  <button
                    type="button"
                    onClick={applyRepairProposal}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#B68A50] px-4 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#9C733E]"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Apply Repair &amp; Save Version</span>
                  </button>
                </div>
              </div>

              {/* Movement & Score Statistics Grid */}
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
                <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-4">
                  <p className="text-xs text-[#8D7B68]">Moved Guests</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-[#B68A50] tabular-nums">
                    {repairProposal.movedGuests.length}
                  </p>
                </div>
                <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-4">
                  <p className="text-xs text-[#8D7B68]">Newly Seated</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-[#2E6B4E] tabular-nums">
                    +{repairProposal.addedGuests.length}
                  </p>
                </div>
                <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-4">
                  <p className="text-xs text-[#8D7B68]">Removed / Unassigned</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-[#A93B32] tabular-nums">
                    {repairProposal.removedGuests.length}
                  </p>
                </div>
                <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-4">
                  <p className="text-xs text-[#8D7B68]">Unchanged Seats</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-[#302C27] tabular-nums">
                    {repairProposal.unchangedCount}
                  </p>
                </div>
                <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-4">
                  <p className="text-xs text-[#8D7B68]">Hard Violations (Old → New)</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-[#35463D] tabular-nums">
                    {repairProposal.conflictsBefore} → {repairProposal.conflictsAfter}
                  </p>
                </div>
                <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-4">
                  <p className="text-xs text-[#8D7B68]">
                    Soft Score (Old → New) · Disruption
                  </p>
                  <p className="mt-1 font-mono text-xl font-semibold text-[#35463D] tabular-nums">
                    {formatOptScore(repairProposal.softScoreBefore)} →{' '}
                    {formatOptScore(repairProposal.softScoreAfter)}
                    {typeof repairProposal.disruptionScore === 'number' && (
                      <span className="ml-2 text-xs font-normal text-[#8D7B68]">
                        (Disruption: {repairProposal.disruptionScore.toFixed(1)})
                      </span>
                    )}
                  </p>
                </div>
              </div>

              {/* Moved / Added / Removed Guest Lists */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                {/* Moved Guests */}
                <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-5 space-y-3">
                  <div className="flex items-center justify-between border-b border-[#D9C5A5]/60 pb-2.5">
                    <div className="flex items-center gap-2">
                      <ArrowRightLeft className="h-4 w-4 text-[#B68A50]" />
                      <h3 className="font-editorial text-lg font-semibold text-[#302C27]">
                        Moved Guests ({repairProposal.movedGuests.length})
                      </h3>
                    </div>
                  </div>
                  {repairProposal.movedGuests.length === 0 ? (
                    <p className="text-xs text-[#8D7B68]">No seated guests changed tables.</p>
                  ) : (
                    <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
                      {repairProposal.movedGuests.map((m) => (
                        <div
                          key={m.guestId}
                          className="rounded-lg border border-[#B68A50]/40 bg-[#F7F3EA]/65 p-3 text-xs"
                        >
                          <p className="font-semibold text-[#302C27]">{m.guestName}</p>
                          <p className="mt-0.5 text-[#8D7B68]">
                            {m.fromTableName ?? 'Unassigned'} →{' '}
                            <span className="font-medium text-[#35463D]">
                              {m.toTableName ?? 'Unassigned'}
                            </span>
                          </p>
                          {m.reason && (
                            <p className="mt-1 text-[11px] text-[#8D7B68]">{m.reason}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Added / Newly Seated */}
                <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-5 space-y-3">
                  <div className="flex items-center justify-between border-b border-[#D9C5A5]/60 pb-2.5">
                    <div className="flex items-center gap-2">
                      <UserPlus className="h-4 w-4 text-[#2E6B4E]" />
                      <h3 className="font-editorial text-lg font-semibold text-[#302C27]">
                        Added / Newly Seated ({repairProposal.addedGuests.length})
                      </h3>
                    </div>
                  </div>
                  {repairProposal.addedGuests.length === 0 ? (
                    <p className="text-xs text-[#8D7B68]">No newly seated guests in this pass.</p>
                  ) : (
                    <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
                      {repairProposal.addedGuests.map((a) => (
                        <div
                          key={a.guestId}
                          className="rounded-lg border border-[#2E6B4E]/35 bg-[#2E6B4E]/5 p-3 text-xs"
                        >
                          <p className="font-semibold text-[#302C27]">{a.guestName}</p>
                          <p className="mt-0.5 text-[#2E6B4E] font-medium">
                            Seated at {a.tableName ?? 'Table'}
                          </p>
                          {a.reason && (
                            <p className="mt-1 text-[11px] text-[#8D7B68]">{a.reason}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Removed / Unassigned */}
                <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-5 space-y-3">
                  <div className="flex items-center justify-between border-b border-[#D9C5A5]/60 pb-2.5">
                    <div className="flex items-center gap-2">
                      <UserMinus className="h-4 w-4 text-[#A93B32]" />
                      <h3 className="font-editorial text-lg font-semibold text-[#302C27]">
                        Removed / Unassigned ({repairProposal.removedGuests.length})
                      </h3>
                    </div>
                  </div>
                  {repairProposal.removedGuests.length === 0 ? (
                    <p className="text-xs text-[#8D7B68]">No guests were removed or unassigned.</p>
                  ) : (
                    <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
                      {repairProposal.removedGuests.map((r) => (
                        <div
                          key={r.guestId}
                          className="rounded-lg border border-[#A93B32]/35 bg-[#A93B32]/5 p-3 text-xs"
                        >
                          <p className="font-semibold text-[#302C27]">{r.guestName}</p>
                          <p className="mt-0.5 text-[#A93B32]">
                            Left {r.tableName ?? 'previous seat'}
                          </p>
                          {r.reason && (
                            <p className="mt-1 text-[11px] text-[#8D7B68]">{r.reason}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Side-by-Side Old vs Updated Seating Plan by Table */}
              <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] overflow-hidden">
                <div className="border-b border-[#D9C5A5]/60 px-6 py-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-editorial text-xl font-semibold text-[#302C27]">
                      Old vs. Updated Seating Plan Comparison
                    </h3>
                    <p className="text-xs text-[#8D7B68]">
                      Moved guests and newly placed arrivals are highlighted across every banquet
                      table.
                    </p>
                  </div>
                </div>

                <div className="divide-y divide-[#D9C5A5]/60">
                  {activeWedding.venue.tables.map((tbl) => {
                    const oldRoster = repairProposal.previousGuests.filter(
                      (g) => isGuestActiveForSeating(g) && g.assignedTableId === tbl.id
                    );
                    const newRoster = repairProposal.proposedGuests.filter(
                      (g) => isGuestActiveForSeating(g) && g.assignedTableId === tbl.id
                    );
                    const hasTableChanges =
                      oldRoster.some(
                        (g) => movedGuestIdSet.has(g.id) || removedGuestIdSet.has(g.id)
                      ) ||
                      newRoster.some(
                        (g) => movedGuestIdSet.has(g.id) || addedGuestIdSet.has(g.id)
                      );

                    return (
                      <div key={tbl.id} className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-4">
                        <div className="lg:col-span-3">
                          <p className="font-editorial text-lg font-semibold text-[#302C27]">
                            {tbl.name}
                          </p>
                          <p className="text-xs text-[#8D7B68] tabular-nums">
                            {oldRoster.length}/{tbl.capacity} → {newRoster.length}/{tbl.capacity}
                          </p>
                          {hasTableChanges && (
                            <p className="mt-1 text-[11px] font-medium text-[#B68A50]">
                              Updated in repair
                            </p>
                          )}
                        </div>

                        <div className="lg:col-span-4 rounded-lg border border-[#D9C5A5]/70 bg-[#F7F3EA]/45 p-3">
                          <p className="text-[11px] font-medium text-[#8D7B68] mb-2">
                            Old Plan ({oldRoster.length})
                          </p>
                          {oldRoster.length === 0 ? (
                            <p className="text-xs text-[#8D7B68]">Empty</p>
                          ) : (
                            <ul className="space-y-1 text-xs">
                              {oldRoster.map((g) => {
                                const departed =
                                  movedGuestIdSet.has(g.id) || removedGuestIdSet.has(g.id);
                                return (
                                  <li
                                    key={g.id}
                                    className={
                                      departed
                                        ? 'text-[#A93B32] line-through'
                                        : 'text-[#302C27]'
                                    }
                                  >
                                    {g.fullName}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>

                        <div className="lg:col-span-5 rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] p-3">
                          <p className="text-[11px] font-medium text-[#35463D] mb-2">
                            Updated Plan ({newRoster.length})
                          </p>
                          {newRoster.length === 0 ? (
                            <p className="text-xs text-[#8D7B68]">Empty</p>
                          ) : (
                            <ul className="space-y-1 text-xs">
                              {newRoster.map((g) => {
                                const movedIn = movedGuestIdSet.has(g.id);
                                const newlyAdded = addedGuestIdSet.has(g.id);
                                return (
                                  <li
                                    key={g.id}
                                    className={
                                      movedIn
                                        ? 'font-semibold text-[#B68A50]'
                                        : newlyAdded
                                        ? 'font-semibold text-[#2E6B4E]'
                                        : 'text-[#302C27]'
                                    }
                                  >
                                    {g.fullName}
                                    {movedIn && (
                                      <span className="ml-1.5 text-[11px] font-normal">
                                        (moved)
                                      </span>
                                    )}
                                    {newlyAdded && (
                                      <span className="ml-1.5 text-[11px] font-normal">
                                        (newly seated)
                                      </span>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 2: Active Conflicts, Unassigned Suggestions & Readiness Audit */}
      {activeTab === 'conflicts' && (
        <div className="space-y-8">
          {/* Section 1: Active Conflicts */}
          <section className="space-y-4">
            <h2 className="font-editorial text-2xl font-semibold text-[#302C27]">
              Seating Conflicts ({evaluation.conflicts.length})
            </h2>

            {evaluation.conflicts.length === 0 ? (
              <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-6 text-sm text-[#2E6B4E]">
                No rule violations, accessibility mismatches, or table capacity overruns detected.
              </div>
            ) : (
              <div className="space-y-4">
                {evaluation.conflicts.map((conflict) => (
                  <div
                    key={conflict.id}
                    className="rounded-xl border border-[#A93B32]/35 bg-[#FFFDF8] p-5 sm:p-6 space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <p className="text-xs font-semibold text-[#A93B32]">
                          {conflict.severity} Priority · {conflict.type.replace(/_/g, ' ')}
                        </p>
                        <h3 className="font-editorial mt-1 text-xl font-semibold text-[#302C27]">
                          {conflict.title}
                        </h3>
                        <p className="mt-1 text-sm text-[#8D7B68]">{conflict.detail}</p>
                      </div>
                    </div>

                    <div className="border-t border-[#D9C5A5]/50 pt-4 space-y-2.5">
                      <p className="text-xs font-medium text-[#302C27]">
                        Quick Reassignment for Affected Guest(s):
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {conflict.guestIds.map((gid) => {
                          const guest = guestsMap.get(gid);
                          if (!guest) return null;
                          const suggestions = suggestTablesForGuest(activeWedding, gid);
                          const topSuggestion = suggestions[0];

                          return (
                            <div
                              key={gid}
                              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#D9C5A5]/70 bg-[#F7F3EA]/50 px-3.5 py-2.5"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-[#302C27] truncate">
                                  {guest.fullName}
                                </p>
                                <p className="text-[11px] text-[#8D7B68] truncate">
                                  Currently:{' '}
                                  {guest.assignedTableId
                                    ? tablesMap.get(guest.assignedTableId)?.name ?? 'Unknown'
                                    : 'Unassigned'}
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                {topSuggestion &&
                                  topSuggestion.table.id !== guest.assignedTableId && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        assignGuestToTable(
                                          guest.id,
                                          topSuggestion.table.id,
                                          `Resolved conflict via suggestion (${topSuggestion.note})`
                                        )
                                      }
                                      className="rounded-md bg-[#35463D] px-2.5 py-1.5 text-[11px] font-medium text-[#FFFDF8] hover:bg-[#2A3830] whitespace-nowrap"
                                    >
                                      Move to {topSuggestion.table.name.split(' · ')[0]}
                                    </button>
                                  )}
                                <select
                                  aria-label={`Reassign ${guest.fullName}`}
                                  value={guest.assignedTableId ?? ''}
                                  onChange={(e) =>
                                    assignGuestToTable(guest.id, e.target.value || null)
                                  }
                                  className="max-w-full min-w-0 rounded-md border border-[#D9C5A5] bg-[#FFFDF8] px-2 py-1.5 text-xs text-[#302C27]"
                                >
                                  <option value="">Unassigned</option>
                                  {activeWedding.venue.tables.map((t) => (
                                    <option key={t.id} value={t.id}>
                                      {t.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Section 2: Unassigned Guests with Recommended Tables */}
          <section className="space-y-4">
            <h2 className="font-editorial text-2xl font-semibold text-[#302C27]">
              Unassigned Guests ({evaluation.unassignedGuests.length})
            </h2>

            {evaluation.unassignedGuests.length === 0 ? (
              <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-6 text-sm text-[#2E6B4E]">
                All confirmed and pending guests are assigned to banquet tables.
              </div>
            ) : (
              <div className="divide-y divide-[#D9C5A5]/60 rounded-xl border border-[#D9C5A5] bg-[#FFFDF8]">
                {evaluation.unassignedGuests.map((guest) => {
                  const suggestions = suggestTablesForGuest(activeWedding, guest.id).slice(0, 3);

                  return (
                    <div
                      key={guest.id}
                      className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                      <div>
                        <div className="flex items-center gap-2 text-xs text-[#8D7B68]">
                          <span>{guest.category}</span>
                          <span>·</span>
                          <span>{guest.familyGroup}</span>
                          <span>·</span>
                          <span>RSVP: {guest.rsvpStatus}</span>
                        </div>
                        <p className="mt-1 text-base font-semibold text-[#302C27]">
                          {guest.fullName}
                        </p>
                        <p className="mt-0.5 text-xs text-[#8D7B68]">
                          {guest.accessibility !== 'None'
                            ? `Accessibility: ${guest.accessibility}`
                            : `Preference: ${guest.seatingPreference}`}{' '}
                          · Dietary: {guest.dietary}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {suggestions.map((s) => (
                          <button
                            key={s.table.id}
                            type="button"
                            onClick={() =>
                              assignGuestToTable(
                                guest.id,
                                s.table.id,
                                `Suggested placement (${s.note})`
                              )
                            }
                            title={s.note}
                            className="rounded-lg border border-[#D9C5A5] bg-[#F7F3EA]/70 px-3 py-2 text-left text-xs transition-colors hover:border-[#B68A50] hover:bg-[#F7F3EA]"
                          >
                            <span className="font-medium text-[#302C27] block">
                              Seat at {s.table.name}
                            </span>
                            <span className="text-[11px] text-[#8D7B68]">{s.note}</span>
                          </button>
                        ))}

                        <select
                          aria-label={`Assign table for ${guest.fullName}`}
                          value=""
                          onChange={(e) => {
                            if (e.target.value) assignGuestToTable(guest.id, e.target.value);
                          }}
                          className="rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2 text-xs text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                        >
                          <option value="">Choose any table...</option>
                          {activeWedding.venue.tables.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Section 3: Final Table Capacity & Dietary Summary */}
          <section className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] overflow-hidden">
            <div className="border-b border-[#D9C5A5]/60 px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#B68A50]" />
                <h2 className="font-editorial text-xl font-semibold text-[#302C27]">
                  Final Table Readiness Audit
                </h2>
              </div>
              <span className="text-xs text-[#8D7B68] tabular-nums">
                {activeWedding.venue.tables.length} tables
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#D9C5A5]/60 bg-[#F7F3EA]/50 text-xs font-medium text-[#8D7B68]">
                    <th className="py-3 pl-6 pr-4">Table</th>
                    <th className="py-3 px-4">Guests Seated</th>
                    <th className="py-3 px-4">Specialty Diets</th>
                    <th className="py-3 pl-4 pr-6 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D9C5A5]/45 text-xs">
                  {activeWedding.venue.tables.map((tbl) => {
                    const seated = evaluation.activeGuests.filter(
                      (g) => g.assignedTableId === tbl.id
                    );
                    const diets = Array.from(
                      new Set(
                        seated
                          .map((g) => g.dietary)
                          .filter((d) => d !== 'None' && d !== 'Vegetarian')
                      )
                    );
                    const over = seated.length > tbl.capacity;

                    return (
                      <tr key={tbl.id} className="hover:bg-[#F7F3EA]/35">
                        <td className="py-3 pl-6 pr-4 font-medium text-[#302C27]">{tbl.name}</td>
                        <td className="py-3 px-4 font-mono tabular-nums text-[#302C27]">
                          {seated.length} / {tbl.capacity}
                        </td>
                        <td className="py-3 px-4 text-[#8D7B68]">
                          {diets.length > 0 ? diets.join(', ') : 'Standard / Vegetarian only'}
                        </td>
                        <td className="py-3 pl-4 pr-6 text-right font-medium">
                          {over ? (
                            <span className="text-[#A93B32]">Over capacity</span>
                          ) : seated.length === 0 ? (
                            <span className="text-[#8D7B68]">Empty</span>
                          ) : (
                            <span className="text-[#2E6B4E]">Ready</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: Version History Timeline */}
      {activeTab === 'versions' && (
        <section className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-6 space-y-4">
          <div>
            <h2 className="font-editorial text-2xl font-semibold text-[#302C27]">
              Version History &amp; Checkpoints
            </h2>
            <p className="mt-1 text-xs text-[#8D7B68]">
              Every solver run, repair pass, and manual checkpoint is logged with timestamps for
              safe side-by-side inspection and rollback.
            </p>
          </div>
          <VersionTimelinePanel />
        </section>
      )}
    </div>
  );
};